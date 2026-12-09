use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use tracing::{info, warn};

use crate::auth::AuthUser;
use crate::db::{eq, neq};
use crate::duty_logic::ts;
use crate::error::{ok, ApiResult, AppError};
use crate::services::duty::active_session;
use crate::services::manager::{self, save_manager_history, QueueRow};
use crate::state::AppState;

#[derive(Deserialize)]
pub struct UpdateStatusReq {
    pub status: Option<String>,
    pub target_discord_id: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct TargetReq {
    pub target_discord_id: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateRemarkReq {
    pub target_discord_id: Option<String>,
    pub remark: String,
}

#[derive(Deserialize)]
pub struct AddVolunteerReq {
    pub name: String,
}

#[derive(Deserialize)]
pub struct UpdateVolunteerReq {
    pub id: String,
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct RemoveVolunteerReq {
    pub id: String,
}

#[derive(Deserialize)]
struct SettingRow {
    value: Option<String>,
}

pub fn validate_queue_status(raw: Option<&str>) -> Result<Option<&str>, AppError> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some("queued") => Ok(Some("queued")),
        Some("manager") => Ok(Some("manager")),
        Some("unavailable") => Ok(Some("unavailable")),
        Some(_) => Err(AppError::BadRequest("สถานะคิวไม่ถูกต้อง".into())),
    }
}

pub fn can_modify_queue(
    caller_id: &str,
    caller_is_admin: bool,
    caller_is_manager: bool,
    target_id: &str,
    existing_status: Option<&str>,
    new_status: Option<&str>,
) -> bool {
    if caller_is_admin || caller_id == target_id {
        return true;
    }
    // Non-admins can NEVER overwrite or kick an active queue manager.
    if existing_status == Some("manager") {
        return false;
    }
    let toggling_unavailable = matches!(
        (new_status, existing_status),
        (Some("unavailable"), _) | (None, Some("unavailable"))
    );
    if toggling_unavailable {
        return true;
    }
    if caller_is_manager {
        return matches!(
            (new_status, existing_status),
            (Some("queued"), _) | (None, Some("queued"))
        );
    }
    false
}

fn resolve_target<'a>(user: &'a AuthUser, target: Option<&'a str>) -> Result<&'a str, AppError> {
    match target.map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) if t != user.discord_id => {
            if !user.is_admin() {
                return Err(AppError::Forbidden);
            }
            Ok(t)
        }
        _ => Ok(&user.discord_id),
    }
}

async fn load_volunteers(st: &AppState) -> Result<Vec<Value>, AppError> {
    let rows: Vec<SettingRow> = st
        .db
        .select("system_settings", &[("select", "value".into()), ("key", eq("queue_volunteers"))])
        .await?;
    let Some(val_str) = rows.first().and_then(|r| r.value.as_deref()) else {
        return Ok(Vec::new());
    };
    Ok(serde_json::from_str::<Vec<Value>>(val_str).unwrap_or_default())
}

async fn save_volunteers(st: &AppState, volunteers: &[Value]) -> Result<(), AppError> {
    let updated_json = serde_json::to_string(volunteers)
        .map_err(|e| AppError::Upstream(format!("serialize volunteers: {e}")))?;
    st.db
        .upsert(
            "system_settings",
            "key",
            &json!({
                "key": "queue_volunteers",
                "value": updated_json,
                "description": "รายชื่อหมออาสา",
                "type": "json"
            }),
        )
        .await
}

async fn clear_other_queued_locked(st: &AppState, exclude_id: &str) -> Result<(), AppError> {
    st.db
        .update(
            "queue_status",
            &[("status", eq("queued")), ("discord_id", neq(exclude_id))],
            &json!({ "status": Value::Null, "manager_start_time": Value::Null, "updated_at": ts(Utc::now()) }),
        )
        .await?;

    let mut volunteers = load_volunteers(st).await?;
    let mut changed = false;
    for v in &mut volunteers {
        if v.get("status").and_then(|s| s.as_str()) == Some("queued")
            && v.get("id").and_then(|i| i.as_str()) != Some(exclude_id)
        {
            v["status"] = Value::Null;
            changed = true;
        }
    }
    if changed {
        save_volunteers(st, &volunteers).await?;
    }
    Ok(())
}

pub async fn update_status(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<UpdateStatusReq>,
) -> ApiResult<()> {
    let target_id = payload
        .target_discord_id
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or(&user.discord_id);
    let new_status = validate_queue_status(payload.status.as_deref())?;

    // Fetch existing queue_status
    let rows: Vec<QueueRow> = st
        .db
        .select(
            "queue_status",
            &[("select", "status,manager_start_time".into()), ("discord_id", eq(target_id))],
        )
        .await?;
    let existing = rows.first();
    let existing_status = existing.and_then(|r| r.status.as_deref());

    let caller_is_manager = if target_id != user.discord_id && !user.is_admin() {
        is_caller_manager(&st, &user).await?
    } else {
        false
    };

    if !can_modify_queue(
        &user.discord_id,
        user.is_admin(),
        caller_is_manager,
        target_id,
        existing_status,
        new_status,
    ) {
        return Err(AppError::Forbidden);
    }

    // Require an active on_duty session (not on break / not clocked out) AND minimum on-duty doctors before becoming manager.
    if new_status == Some("manager") {
        let on_duty = active_session(&st.db, target_id)
            .await?
            .is_some_and(|s| s.status == "on_duty");
        if !on_duty {
            return Err(AppError::BadRequest(
                "แพทย์ต้องกำลังเข้าเวร (ไม่อยู่ระหว่างพักเบรก) จึงจะเป็นผู้จัดการคิวได้".into(),
            ));
        }
        let min_required = manager::get_min_doctors_for_manager(&st.db).await;
        let on_duty_count = manager::count_on_duty_doctors(&st.db).await?;
        if !manager::meets_min_doctors_for_manager(on_duty_count, min_required) {
            return Err(AppError::BadRequest(format!(
                "ต้องมีแพทย์เข้าเวรอย่างน้อย {min_required} คนจึงจะรันคิวได้ (ปัจจุบันเข้าเวรอยู่ {on_duty_count} คน)"
            )));
        }
    }

    let now = Utc::now();
    let leaving_manager_start = if existing_status == Some("manager") && new_status != Some("manager") {
        existing.and_then(|r| r.manager_start_time)
    } else {
        None
    };

    // Serialize "queued" transitions so only one doctor/volunteer holds queued at a time.
    let _qguard = if new_status == Some("queued") {
        Some(st.queue_lock.lock().await)
    } else {
        None
    };

    if new_status == Some("queued") {
        clear_other_queued_locked(&st, target_id).await?;
    }

    if let Some(start) = leaving_manager_start {
        // Atomically transition out of "manager" first; only the winner records history.
        let claimed = st
            .db
            .update(
                "queue_status",
                &[("discord_id", eq(target_id)), ("status", eq("manager"))],
                &json!({
                    "status": new_status,
                    "manager_start_time": Value::Null,
                    "updated_at": ts(now)
                }),
            )
            .await?;
        if claimed == 0 {
            return Err(AppError::Conflict("สถานะคิวเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า".into()));
        }
        if let Err(e) = save_manager_history(&st.db, target_id, start).await {
            warn!("Failed to save manager history for {target_id}: {e:?}");
        }
    } else {
        match new_status {
            None => {
                st.db
                    .update(
                        "queue_status",
                        &[("discord_id", eq(target_id))],
                        &json!({
                            "status": Value::Null,
                            "manager_start_time": Value::Null,
                            "updated_at": ts(now)
                        }),
                    )
                    .await?;
            }
            Some("manager") => {
                let manager_start = existing
                    .and_then(|r| if r.status.as_deref() == Some("manager") { r.manager_start_time } else { None })
                    .unwrap_or(now);

                st.db
                    .upsert(
                        "queue_status",
                        "discord_id",
                        &json!({
                            "discord_id": target_id,
                            "status": "manager",
                            "manager_start_time": ts(manager_start),
                            "updated_at": ts(now)
                        }),
                    )
                    .await?;
            }
            Some(valid) => {
                st.db
                    .upsert(
                        "queue_status",
                        "discord_id",
                        &json!({
                            "discord_id": target_id,
                            "status": valid,
                            "manager_start_time": Value::Null,
                            "updated_at": ts(now)
                        }),
                    )
                    .await?;
            }
        }
    }

    info!("📋 [Queue] Doctor {target_id} updated status to {new_status:?}");
    Ok(ok("อัปเดตสถานะคิวสำเร็จ"))
}

async fn is_caller_manager(st: &AppState, user: &AuthUser) -> Result<bool, AppError> {
    let caller_rows: Vec<QueueRow> = st
        .db
        .select(
            "queue_status",
            &[
                ("select", "status,manager_start_time".into()),
                ("discord_id", eq(&user.discord_id)),
            ],
        )
        .await?;
    Ok(caller_rows.first().and_then(|r| r.status.as_deref()) == Some("manager"))
}

pub fn can_edit_remark(caller_id: &str, is_admin: bool, is_manager: bool, target_id: &str) -> bool {
    is_admin || is_manager || caller_id == target_id
}

pub fn can_manage_volunteer_status(
    is_admin: bool,
    is_manager: bool,
    existing_status: Option<&str>,
    new_status: Option<&str>,
) -> bool {
    if is_admin || is_manager {
        return true;
    }
    existing_status != Some("queued") && new_status != Some("queued")
}

pub async fn update_remark(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<UpdateRemarkReq>,
) -> ApiResult<()> {
    let target_id = req
        .target_discord_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&user.discord_id);
    let remark = req.remark.trim();
    if remark.chars().count() > 200 {
        return Err(AppError::BadRequest("หมายเหตุต้องไม่เกิน 200 ตัวอักษร".into()));
    }

    let caller_is_manager = if target_id != user.discord_id && !user.is_admin() {
        is_caller_manager(&st, &user).await?
    } else {
        false
    };
    if !can_edit_remark(&user.discord_id, user.is_admin(), caller_is_manager, target_id) {
        return Err(AppError::Forbidden);
    }

    st.db
        .upsert(
            "queue_status",
            "discord_id",
            &json!({
                "discord_id": target_id,
                "remark": remark,
                "updated_at": ts(Utc::now())
            }),
        )
        .await?;
    Ok(ok("บันทึกหมายเหตุสำเร็จ"))
}

pub async fn add_volunteer(
    State(st): State<Arc<AppState>>,
    _user: AuthUser,
    Json(req): Json<AddVolunteerReq>,
) -> ApiResult<()> {
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อแพทย์อาสา (1-80 ตัวอักษร)".into()));
    }

    let _qguard = st.queue_lock.lock().await;
    let mut volunteers = load_volunteers(&st).await?;
    if volunteers.iter().any(|v| {
        v.get("name")
            .and_then(|n| n.as_str())
            .is_some_and(|existing| existing.eq_ignore_ascii_case(name))
    }) {
        return Err(AppError::Conflict("มีรายชื่อแพทย์อาสานี้อยู่ในคิวแล้ว".into()));
    }

    let now = Utc::now();
    let volunteer_id = format!("vol_{}_{}", now.timestamp_millis(), volunteers.len() + 1);
    volunteers.push(json!({
        "id": volunteer_id,
        "name": name,
        "status": Value::Null,
        "added_at": ts(now)
    }));
    save_volunteers(&st, &volunteers).await?;
    Ok(ok("เพิ่มแพทย์อาสาสำเร็จ"))
}

pub async fn update_volunteer(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<UpdateVolunteerReq>,
) -> ApiResult<()> {
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสแพทย์อาสา".into()));
    }
    let new_status = validate_queue_status(req.status.as_deref())?;
    if new_status == Some("manager") {
        return Err(AppError::BadRequest("แพทย์อาสาไม่สามารถเป็นผู้จัดการคิวได้".into()));
    }

    let _qguard = st.queue_lock.lock().await;
    let mut volunteers = load_volunteers(&st).await?;
    let Some(existing_status) = volunteers
        .iter()
        .find(|x| x.get("id").and_then(|s| s.as_str()) == Some(id))
        .map(|v| v.get("status").and_then(|s| s.as_str()).map(str::to_owned))
    else {
        return Err(AppError::NotFound("ไม่พบรายชื่อแพทย์อาสา".into()));
    };

    let caller_is_manager = if !user.is_admin()
        && (new_status == Some("queued") || existing_status.as_deref() == Some("queued"))
    {
        is_caller_manager(&st, &user).await?
    } else {
        false
    };
    if !can_manage_volunteer_status(
        user.is_admin(),
        caller_is_manager,
        existing_status.as_deref(),
        new_status,
    ) {
        return Err(AppError::Forbidden);
    }

    if new_status == Some("queued") {
        clear_other_queued_locked(&st, id).await?;
    }

    if let Some(v) = volunteers
        .iter_mut()
        .find(|x| x.get("id").and_then(|s| s.as_str()) == Some(id))
    {
        v["status"] = match new_status {
            Some(s) => Value::String(s.to_string()),
            None => Value::Null,
        };
    }
    save_volunteers(&st, &volunteers).await?;
    Ok(ok("อัปเดตสถานะแพทย์อาสาสำเร็จ"))
}

pub async fn remove_volunteer(
    State(st): State<Arc<AppState>>,
    _user: AuthUser,
    Json(req): Json<RemoveVolunteerReq>,
) -> ApiResult<()> {
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสแพทย์อาสา".into()));
    }

    let _qguard = st.queue_lock.lock().await;
    let mut volunteers = load_volunteers(&st).await?;
    volunteers.retain(|x| x.get("id").and_then(|s| s.as_str()) != Some(id));
    save_volunteers(&st, &volunteers).await?;

    // Clean up any legacy queue_status row from before volunteer isolation
    let _ = st.db.delete("queue_status", &[("discord_id", eq(id))]).await;
    Ok(ok("ลบแพทย์อาสาสำเร็จ"))
}

pub async fn clear_queue(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    payload: Option<Json<TargetReq>>,
) -> ApiResult<()> {
    let target_id = resolve_target(&user, payload.as_ref().and_then(|p| p.target_discord_id.as_deref()))?;
    manager::clear_queue_for(&st.db, target_id).await?;
    info!("📋 [Queue] Doctor {target_id} cleared queue status");
    Ok(ok("เคลียร์สถานะคิวเรียบร้อย"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_status_allowlist_rejects_arbitrary_values() {
        assert_eq!(validate_queue_status(None).unwrap(), None);
        assert_eq!(validate_queue_status(Some("")).unwrap(), None);
        assert_eq!(validate_queue_status(Some("queued")).unwrap(), Some("queued"));
        assert_eq!(validate_queue_status(Some("manager")).unwrap(), Some("manager"));
        assert_eq!(validate_queue_status(Some("unavailable")).unwrap(), Some("unavailable"));
        assert!(validate_queue_status(Some("story")).is_err());
        assert!(validate_queue_status(Some("hacked")).is_err());
    }

    #[test]
    fn non_admin_cannot_overwrite_active_manager() {
        // Non-admin trying to mark an active manager as unavailable or queued -> blocked!
        assert!(!can_modify_queue("u1", false, false, "mgr1", Some("manager"), Some("unavailable")));
        assert!(!can_modify_queue("u1", false, true, "mgr1", Some("manager"), Some("queued")));
        assert!(!can_modify_queue("u1", false, true, "mgr1", Some("manager"), None));

        // Non-admin CAN toggle unavailable on a normal doctor
        assert!(can_modify_queue("u1", false, false, "u2", None, Some("unavailable")));
        assert!(can_modify_queue("u1", false, false, "u2", Some("unavailable"), None));
        assert!(!can_modify_queue("u1", false, false, "u2", Some("queued"), None));

        // Manager CAN toggle queued on a non-manager
        assert!(can_modify_queue("mgr1", false, true, "u2", None, Some("queued")));
        assert!(can_modify_queue("mgr1", false, true, "u2", Some("queued"), None));
        assert!(!can_modify_queue("mgr1", false, true, "u2", None, Some("manager")));

        // Admin & self always allowed
        assert!(can_modify_queue("admin1", true, false, "mgr1", Some("manager"), None));
        assert!(can_modify_queue("mgr1", false, true, "mgr1", Some("manager"), None));
    }

    #[test]
    fn resolve_target_trims_empty_string_to_self() {
        let user = AuthUser {
            discord_id: "111".into(),
            role: "medic".into(),
            ic_name: "Dr. A".into(),
        };
        assert_eq!(resolve_target(&user, Some("   ")).unwrap(), "111");
        assert_eq!(resolve_target(&user, Some("")).unwrap(), "111");
        assert!(resolve_target(&user, Some("222")).is_err());
    }

    #[test]
    fn remark_and_volunteer_authorization_guards() {
        // Remark: only self, manager, or admin
        assert!(can_edit_remark("u1", false, false, "u1"));
        assert!(!can_edit_remark("u1", false, false, "u2"));
        assert!(can_edit_remark("mgr", false, true, "u2"));
        assert!(can_edit_remark("adm", true, false, "u2"));

        // Volunteer: regular medic cannot assign or clear 'queued', can toggle unavailable
        assert!(!can_manage_volunteer_status(false, false, None, Some("queued")));
        assert!(!can_manage_volunteer_status(false, false, Some("queued"), None));
        assert!(can_manage_volunteer_status(false, false, None, Some("unavailable")));
        assert!(can_manage_volunteer_status(false, false, Some("unavailable"), None));
        assert!(can_manage_volunteer_status(false, true, None, Some("queued")));
        assert!(can_manage_volunteer_status(true, false, Some("queued"), None));
    }
}
