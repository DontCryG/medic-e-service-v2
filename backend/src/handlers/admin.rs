use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use tracing::info;

use crate::auth::{is_active_staff_role, is_valid_role, normalize_role, AuthUser};
use crate::db::eq;
use crate::error::{ok, ApiResult, AppError};
use crate::services::personnel_history::{
    classify_admin_update, notify_user, record_history, reset_user_operational_history,
    resolve_position_by_name, resolve_position_name, should_reset_on_transition,
    PersonnelHistoryEntry, DEFAULT_REHIRE_POSITION_NAME, DEFAULT_REHIRE_ROLE,
};
use crate::state::AppState;

#[derive(Deserialize)]
pub struct DeleteUserReq {
    pub target_discord_id: String,
}

#[derive(Deserialize)]
pub struct UpdateUserReq {
    pub target_discord_id: String,
    pub role: String,
    pub position_id: Option<String>,
    pub reason: Option<String>,
}

#[derive(Deserialize)]
pub struct PromoteUserReq {
    pub target_discord_id: String,
    pub role: String,
    pub position_id: Option<String>,
    pub reason: Option<String>,
}

#[derive(Deserialize)]
pub struct RehireUserReq {
    pub target_discord_id: String,
    pub reason: Option<String>,
}

#[derive(Deserialize)]
pub struct RejectUserReq {
    pub target_discord_id: String,
    pub reason: Option<String>,
}

#[derive(Deserialize)]
struct TargetUserRow {
    role: Option<String>,
    position_id: Option<String>,
    rehire_requested_at: Option<String>,
}

pub fn can_delete_user(
    caller_id: &str,
    caller_role: &str,
    target_id: &str,
    target_role: &str,
) -> Result<(), AppError> {
    if caller_id == target_id {
        return Err(AppError::BadRequest("ไม่สามารถลบบัญชีของตัวเองได้".into()));
    }
    if normalize_role(target_role) == "superadmin" && normalize_role(caller_role) != "superadmin" {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

pub fn can_assign_role(
    caller_role: &str,
    target_existing_role: &str,
    new_role: &str,
) -> Result<(), AppError> {
    if !is_valid_role(new_role) {
        return Err(AppError::BadRequest("บทบาทที่ระบุไม่ถูกต้อง".into()));
    }
    let caller_is_super = normalize_role(caller_role) == "superadmin";
    if !caller_is_super
        && (normalize_role(target_existing_role) == "superadmin" || normalize_role(new_role) == "superadmin")
    {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

pub fn can_promote_to_active_staff(
    caller_role: &str,
    target_existing_role: &str,
    expected_existing_role: &str,
    new_role: &str,
) -> Result<(), AppError> {
    if normalize_role(target_existing_role) != expected_existing_role {
        return Err(AppError::Conflict(format!(
            "สถานะปัจจุบันของบุคลากรไม่ตรงกับรายการที่เลือก ({})",
            target_existing_role
        )));
    }
    if !is_active_staff_role(new_role) {
        return Err(AppError::BadRequest(
            "บทบาทที่อนุมัติต้องเป็นบทบาทบุคลากรที่ใช้งานได้ (เช่น medic หรือตำแหน่งบริหาร)".into(),
        ));
    }
    can_assign_role(caller_role, target_existing_role, new_role)
}

async fn validate_optional_position(
    st: &AppState,
    raw_position_id: Option<&str>,
) -> Result<(Option<String>, Option<String>), AppError> {
    let Some(pid) = raw_position_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok((None, None));
    };
    let name = resolve_position_name(&st.db, Some(pid))
        .await
        .ok_or_else(|| AppError::BadRequest("ไม่พบตำแหน่งที่ระบุในระบบ".into()))?;
    Ok((Some(pid.to_string()), Some(name)))
}

async fn transition_user_to_active_staff(
    st: &AppState,
    admin: &AuthUser,
    target_discord_id: &str,
    new_role: &str,
    new_position: (Option<String>, Option<String>),
    reason: Option<&str>,
    expected_existing_role: &str,
    history_event: &str,
    audit_action: &str,
    notif_title: &str,
    notif_message: &str,
    success_message: &str,
) -> ApiResult<()> {
    if !admin.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Discord ID ของบุคลากร".into()));
    }
    let new_role = normalize_role(new_role);

    let rows: Vec<TargetUserRow> = st
        .db
        .select(
            "users",
            &[
                ("select", "role,position_id,rehire_requested_at".into()),
                ("discord_id", eq(target_id)),
            ],
        )
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let existing_role = normalize_role(existing.role.as_deref().unwrap_or(""));
    can_promote_to_active_staff(&admin.role, &existing_role, expected_existing_role, &new_role)?;

    let (new_position_id, new_position_name) = new_position;

    st.db
        .update(
            "users",
            &[("discord_id", eq(target_id))],
            &json!({
                "role": new_role,
                "position_id": new_position_id,
                "rehire_requested_at": Value::Null,
                "rehire_reason": Value::Null,
            }),
        )
        .await?;
    st.auth_cache.invalidate_discord_id(target_id).await;

    let reset_summary = if should_reset_on_transition(Some(history_event)) {
        Some(reset_user_operational_history(&st.db, target_id).await?)
    } else {
        None
    };

    let clean_reason = reason.map(str::trim).filter(|s| !s.is_empty());

    record_history(
        &st.db,
        PersonnelHistoryEntry {
            discord_id: target_id,
            event_type: history_event,
            previous_role: Some(&existing_role),
            new_role: Some(&new_role),
            previous_position_id: existing.position_id.as_deref(),
            previous_position_name: None,
            new_position_id: new_position_id.as_deref(),
            new_position_name: new_position_name.as_deref(),
            reason: clean_reason,
            actor_discord_id: Some(&admin.discord_id),
            actor_name: Some(&admin.ic_name),
            source_leave_id: None,
        },
    )
    .await?;

    notify_user(
        &st.db,
        target_id,
        notif_title,
        notif_message,
        "personnel_status",
        "/dashboard",
    )
    .await;

    crate::services::audit::log_action(
        &st.db,
        &admin.discord_id,
        Some(&admin.ic_name),
        audit_action,
        "user",
        Some(target_id),
        Some(&json!({
            "role": new_role,
            "position_id": new_position_id,
            "position_name": new_position_name,
            "reason": clean_reason,
            "reset_summary": reset_summary,
        })),
    )
    .await;

    info!("✅ [Admin] {audit_action} for {target_id} by {}", admin.discord_id);
    Ok(ok(success_message))
}

use serde_json::Value;

pub async fn approve_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<PromoteUserReq>,
) -> ApiResult<()> {
    let resolved_position = validate_optional_position(&st, payload.position_id.as_deref()).await?;
    transition_user_to_active_staff(
        &st,
        &user,
        &payload.target_discord_id,
        &payload.role,
        resolved_position,
        payload.reason.as_deref(),
        "user",
        "approved",
        "USER_APPROVE",
        "อนุมัติสิทธิ์เข้าใช้งานระบบแล้ว",
        "บัญชีบุคลากรของคุณได้รับการอนุมัติเรียบร้อยแล้ว สามารถเข้าใช้งานระบบได้ทันที",
        "อนุมัติผู้สมัครใหม่เรียบร้อยแล้ว",
    )
    .await
}

pub async fn rehire_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<RehireUserReq>,
) -> ApiResult<()> {
    let (pos_id, pos_name) = resolve_position_by_name(&st.db, DEFAULT_REHIRE_POSITION_NAME).await?;
    transition_user_to_active_staff(
        &st,
        &user,
        &payload.target_discord_id,
        DEFAULT_REHIRE_ROLE,
        (Some(pos_id), Some(pos_name)),
        payload.reason.as_deref(),
        "resigned",
        "rehired",
        "USER_REHIRE",
        "อนุมัติรับกลับเข้าทำงานแล้ว",
        "คำขอรับกลับเข้าทำงานของคุณได้รับการอนุมัติในตำแหน่งนักเรียนแพทย์แล้ว ยินดีต้อนรับกลับมาปฏิบัติงานครับ",
        "รับบุคลากรกลับเข้าทำงานในตำแหน่งนักเรียนแพทย์เรียบร้อยแล้ว",
    )
    .await
}

pub async fn reject_registration(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<RejectUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Discord ID ของบุคลากร".into()));
    }

    let rows: Vec<TargetUserRow> = st
        .db
        .select(
            "users",
            &[("select", "role,position_id,rehire_requested_at".into()), ("discord_id", eq(target_id))],
        )
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let existing_role = normalize_role(existing.role.as_deref().unwrap_or(""));
    if existing_role != "user" {
        return Err(AppError::Conflict("สามารถปฏิเสธคำขอได้เฉพาะผู้ที่อยู่ระหว่างรออนุมัติ (User) เท่านั้น".into()));
    }

    let clean_reason = payload
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("ไม่ผ่านการพิจารณาอนุมัติสิทธิ์");

    record_history(
        &st.db,
        PersonnelHistoryEntry {
            discord_id: target_id,
            event_type: "rejected",
            previous_role: Some("user"),
            new_role: None,
            previous_position_id: None,
            previous_position_name: None,
            new_position_id: None,
            new_position_name: None,
            reason: Some(clean_reason),
            actor_discord_id: Some(&user.discord_id),
            actor_name: Some(&user.ic_name),
            source_leave_id: None,
        },
    )
    .await?;

    st.db.delete_minimal("notifications", &[("discord_id", eq(target_id))]).await?;
    let deleted = st.db.delete("users", &[("discord_id", eq(target_id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    }
    st.auth_cache.invalidate_discord_id(target_id).await;

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_REJECT_REGISTRATION",
        "user",
        Some(target_id),
        Some(&json!({ "reason": clean_reason })),
    )
    .await;

    info!("🚫 [Admin] Pending registration {target_id} rejected by {}", user.discord_id);
    Ok(ok("ปฏิเสธคำขอลงทะเบียนเรียบร้อยแล้ว"))
}

pub async fn reject_rehire(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<RejectUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Discord ID ของบุคลากร".into()));
    }

    let rows: Vec<TargetUserRow> = st
        .db
        .select(
            "users",
            &[("select", "role,position_id,rehire_requested_at".into()), ("discord_id", eq(target_id))],
        )
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let existing_role = normalize_role(existing.role.as_deref().unwrap_or(""));
    if existing_role != "resigned" {
        return Err(AppError::Conflict("บุคลากรท่านนี้ไม่ได้อยู่ในสถานะพ้นสภาพ".into()));
    }
    if existing.rehire_requested_at.is_none() {
        return Err(AppError::BadRequest("ไม่พบคำขอขอกลับเข้าทำงานที่รอพิจารณา".into()));
    }

    let clean_reason = payload
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("ยังไม่อนุมัติรับกลับเข้าทำงานในขณะนี้");

    st.db
        .update(
            "users",
            &[("discord_id", eq(target_id))],
            &json!({
                "rehire_requested_at": Value::Null,
                "rehire_reason": Value::Null,
            }),
        )
        .await?;

    record_history(
        &st.db,
        PersonnelHistoryEntry {
            discord_id: target_id,
            event_type: "rehire_rejected",
            previous_role: Some("resigned"),
            new_role: Some("resigned"),
            previous_position_id: None,
            previous_position_name: None,
            new_position_id: None,
            new_position_name: None,
            reason: Some(clean_reason),
            actor_discord_id: Some(&user.discord_id),
            actor_name: Some(&user.ic_name),
            source_leave_id: None,
        },
    )
    .await?;

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_REHIRE_REJECT",
        "user",
        Some(target_id),
        Some(&json!({ "reason": clean_reason })),
    )
    .await;

    info!("🚫 [Admin] Rehire request for {target_id} rejected by {}", user.discord_id);
    Ok(ok("ปฏิเสธคำขอขอกลับเข้าทำงานเรียบร้อยแล้ว"))
}

pub async fn update_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<UpdateUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Discord ID ของบุคลากร".into()));
    }
    let new_role = normalize_role(&payload.role);

    let rows: Vec<TargetUserRow> = st
        .db
        .select(
            "users",
            &[("select", "role,position_id,rehire_requested_at".into()), ("discord_id", eq(target_id))],
        )
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let existing_role = normalize_role(existing.role.as_deref().unwrap_or(""));
    can_assign_role(&user.role, &existing_role, &new_role)?;

    let (new_position_id, new_position_name) = if new_role == "resigned" {
        (None, None)
    } else {
        validate_optional_position(&st, payload.position_id.as_deref()).await?
    };

    let mut update_body = json!({
        "role": new_role,
        "position_id": new_position_id,
    });
    if new_role == "resigned" || is_active_staff_role(&new_role) {
        update_body["rehire_requested_at"] = Value::Null;
        update_body["rehire_reason"] = Value::Null;
    }

    st.db
        .update("users", &[("discord_id", eq(target_id))], &update_body)
        .await?;
    st.auth_cache.invalidate_discord_id(target_id).await;

    let clean_reason = payload
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let event_type = classify_admin_update(
        &existing_role,
        &new_role,
        existing.position_id.as_deref(),
        new_position_id.as_deref(),
    );

    let reset_summary = if should_reset_on_transition(event_type) {
        Some(reset_user_operational_history(&st.db, target_id).await?)
    } else {
        None
    };

    if let Some(event_type) = event_type {
        let prev_position_name =
            resolve_position_name(&st.db, existing.position_id.as_deref()).await;
        let fallback_reason = match event_type {
            "resigned" => Some("แอดมินปรับสถานะเป็นพ้นสภาพ"),
            "rehired" => Some("แอดมินรับกลับเข้าทำงาน (รีเซ็ตประวัติการทำงานเดิมทั้งหมด)"),
            "approved" => Some("แอดมินอนุมัติสิทธิ์เข้าทำงาน"),
            _ => None,
        };
        record_history(
            &st.db,
            PersonnelHistoryEntry {
                discord_id: target_id,
                event_type,
                previous_role: Some(&existing_role),
                new_role: Some(&new_role),
                previous_position_id: existing.position_id.as_deref(),
                previous_position_name: prev_position_name.as_deref(),
                new_position_id: new_position_id.as_deref(),
                new_position_name: new_position_name.as_deref(),
                reason: clean_reason.or(fallback_reason),
                actor_discord_id: Some(&user.discord_id),
                actor_name: Some(&user.ic_name),
                source_leave_id: None,
            },
        )
        .await?;

        if event_type == "rehired" {
            notify_user(
                &st.db,
                target_id,
                "อนุมัติรับกลับเข้าทำงานแล้ว",
                "คำขอรับกลับเข้าทำงานของคุณได้รับการอนุมัติแล้ว ยินดีต้อนรับกลับมาปฏิบัติงานครับ",
                "personnel_status",
                "/dashboard",
            )
            .await;
        }
    }

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_UPDATE",
        "user",
        Some(target_id),
        Some(&json!({
            "role": new_role,
            "position_id": new_position_id,
            "reason": clean_reason,
            "reset_summary": reset_summary,
        })),
    )
    .await;

    info!("👤 [Admin] Personnel {target_id} updated by admin {}", user.discord_id);
    Ok(ok("บันทึกข้อมูลบุคลากรสำเร็จ"))
}

pub async fn delete_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<DeleteUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("Target Discord ID is required".into()));
    }

    let rows: Vec<TargetUserRow> = st
        .db
        .select("users", &[("select", "role".into()), ("discord_id", eq(target_id))])
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let target_role = existing.role.as_deref().unwrap_or("");
    can_delete_user(&user.discord_id, &user.role, target_id, target_role)?;

    // 1. Delete operational records & permanent personnel_history before deleting user
    st.db.delete_minimal_if_exists("personnel_history", &[("discord_id", eq(target_id))]).await?;
    reset_user_operational_history(&st.db, target_id).await?;

    // 2. Delete user record from users table
    let deleted = st.db.delete("users", &[("discord_id", eq(target_id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    }
    st.auth_cache.invalidate_discord_id(target_id).await;

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_DELETE",
        "user",
        Some(target_id),
        None,
    )
    .await;

    info!("🗑️ [Admin] Personnel {target_id} deleted successfully by admin {}", user.discord_id);
    Ok(ok("ลบข้อมูลบุคลากรสำเร็จ"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_user_blocks_self_and_protects_superadmin() {
        assert!(matches!(
            can_delete_user("111", "superadmin", "111", "superadmin"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            can_delete_user("222", "admin", "111", "superadmin"),
            Err(AppError::Forbidden)
        ));
        assert!(can_delete_user("222", "admin", "333", "medic").is_ok());
        assert!(can_delete_user("111", "superadmin", "222", "superadmin").is_ok());
    }

    #[test]
    fn role_assignment_enforces_allowlist_and_superadmin_guard() {
        assert!(can_assign_role("admin", "medic", "director").is_ok());
        assert!(can_assign_role("admin", "medic", "superadmin").is_err());
        assert!(can_assign_role("admin", "superadmin", "medic").is_err());
        assert!(can_assign_role("superadmin", "medic", "superadmin").is_ok());
        assert!(can_assign_role("superadmin", "medic", "godmode").is_err());
    }

    #[test]
    fn promote_guard_requires_expected_state_and_active_role() {
        assert!(can_promote_to_active_staff("admin", "user", "user", "medic").is_ok());
        assert!(can_promote_to_active_staff("admin", "resigned", "resigned", "director").is_ok());
        assert!(matches!(
            can_promote_to_active_staff("admin", "medic", "user", "medic"),
            Err(AppError::Conflict(_))
        ));
        assert!(matches!(
            can_promote_to_active_staff("admin", "user", "user", "user"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            can_promote_to_active_staff("admin", "resigned", "resigned", "resigned"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            can_promote_to_active_staff("admin", "resigned", "resigned", "superadmin"),
            Err(AppError::Forbidden)
        ));
    }
}
