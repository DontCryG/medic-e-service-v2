use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use tracing::info;
use crate::auth::AuthUser;
use crate::db::eq;
use crate::duty_logic::{minutes, round4, ts};
use crate::error::{ok, ok_with, ApiResult, AppError};
use crate::services::audit;
use crate::services::discord;
use crate::services::duty::{self, active_session};
use crate::services::manager::{self, QueueRow};
use crate::state::AppState;

const MAX_MANUAL_DUTY_MINUTES: i64 = 7 * 24 * 60;

#[derive(Deserialize, Default)]
pub struct DutyActionReq {
    pub target_discord_id: Option<String>,
}

fn resolve_target<'a>(user: &'a AuthUser, payload: Option<&'a DutyActionReq>) -> Result<&'a str, AppError> {
    let target = payload
        .and_then(|p| p.target_discord_id.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match target {
        Some(t) if t != user.discord_id => {
            if !user.is_admin() {
                return Err(AppError::Forbidden);
            }
            Ok(t)
        }
        _ => Ok(&user.discord_id),
    }
}

fn changed_elsewhere() -> AppError {
    AppError::Conflict("สถานะเวรเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า".into())
}

pub async fn clock_in(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    payload: Option<Json<DutyActionReq>>,
) -> ApiResult<()> {
    let target_id = resolve_target(&user, payload.as_ref().map(|p| &p.0))?;
    if active_session(&st.db, target_id).await?.is_some() {
        return Err(AppError::Conflict("คุณเข้าเวรอยู่แล้ว".into()));
    }
    st.db
        .insert(
            "duty_logs",
            &json!({ "discord_id": target_id, "status": "on_duty", "clock_in": ts(Utc::now()), "total_break_minutes": 0 }),
        )
        .await?;
    info!("🩺 [Clock-In] Doctor {target_id} clocked in successfully");
    discord::notify_clock_in(Arc::clone(&st), target_id.to_string());
    Ok(ok("เข้าเวรสำเร็จ"))
}

pub async fn toggle_break(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    payload: Option<Json<DutyActionReq>>,
) -> ApiResult<Value> {
    let target_id = resolve_target(&user, payload.as_ref().map(|p| &p.0))?;
    let s = active_session(&st.db, target_id)
        .await?
        .ok_or_else(|| AppError::BadRequest("คุณยังไม่ได้เข้าเวร".into()))?;
    let now = Utc::now();

    if s.status == "on_duty" {
        let n = st
            .db
            .update(
                "duty_logs",
                &[("id", eq(&s.id)), ("status", eq("on_duty"))],
                &json!({ "status": "on_break", "last_break_start": ts(now) }),
            )
            .await?;
        if n == 0 {
            return Err(changed_elsewhere());
        }
        // Doctors on break leave the queue; auto-release active manager if fewer than minimum on-duty doctors remain.
        manager::clear_queue_for(&st.db, target_id).await?;
        if let Err(e) = manager::release_managers_if_below_minimum(&st.db).await {
            tracing::warn!("failed to check minimum on-duty doctors after break start: {e:?}");
        }
        info!("☕ [Break Start] Doctor {target_id} started break");
        discord::notify_break(Arc::clone(&st), target_id.to_string(), true);
        return Ok(ok_with("เริ่มพักเบรก", json!({ "status": "on_break" })));
    }

    // Coming back from break. The 15-minute limit is enforced here, not in the browser.
    if let Some(deadline) = s.break_deadline().filter(|d| *d <= now) {
        duty::close_session(&st.db, &s, deadline, "eq.on_break").await?.ok_or_else(changed_elsewhere)?;
        info!("🚨 [Auto Clock-Out] Doctor {target_id} exceeded 15m break limit");
        discord::notify_auto_clock_out(Arc::clone(&st), target_id.to_string());
        return Ok(ok_with(
            "พักเบรกเกิน 15 นาที ระบบออกเวรให้อัตโนมัติแล้ว",
            json!({ "status": "completed" }),
        ));
    }

    let since = s.last_break_start.unwrap_or(now);
    let total_break = round4(s.total_break_minutes.unwrap_or(0.0) + minutes(since, now));
    let n = st
        .db
        .update(
            "duty_logs",
            &[("id", eq(&s.id)), ("status", eq("on_break"))],
            &json!({ "status": "on_duty", "total_break_minutes": total_break, "last_break_start": null }),
        )
        .await?;
    if n == 0 {
        return Err(changed_elsewhere());
    }
    info!("🩺 [Break End] Doctor {target_id} resumed duty (total break: {total_break:.2} mins)");
    discord::notify_break(Arc::clone(&st), target_id.to_string(), false);
    Ok(ok_with("กลับเข้าเวรสำเร็จ", json!({ "status": "on_duty" })))
}

pub async fn clock_out(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    payload: Option<Json<DutyActionReq>>,
) -> ApiResult<Value> {
    let target_id = resolve_target(&user, payload.as_ref().map(|p| &p.0))?;
    let s = active_session(&st.db, target_id)
        .await?
        .ok_or_else(|| AppError::BadRequest("คุณยังไม่ได้เข้าเวร".into()))?;

    let queue: Vec<QueueRow> = st
        .db
        .select("queue_status", &[("select", "status,manager_start_time".into()), ("discord_id", eq(target_id))])
        .await?;
    if let Some("manager") = queue.first().and_then(|q| q.status.as_deref()) {
        return Err(AppError::Conflict("คุณเป็นหมอรันคิวอยู่ กรุณาออกจากหมอรันคิวก่อนออกเวร".into()));
    }

    // If the break already ran out, the shift ended at the 15-minute mark, not now.
    let now = Utc::now();
    let at = s.break_deadline().filter(|d| *d <= now).unwrap_or(now);
    let closed = duty::close_session(&st.db, &s, at, "in.(on_duty,on_break)")
        .await?
        .ok_or_else(changed_elsewhere)?;

    info!("🚪 [Clock-Out] Doctor {target_id} clocked out: {} mins (deleted: {})", closed.duty_minutes, closed.deleted);
    discord::notify_clock_out(Arc::clone(&st), target_id.to_string(), closed.duty_minutes, closed.deleted);

    let message = if closed.deleted { "ยกเลิกการเข้าเวรเนื่องจากเวลาไม่ถึง 1 นาที" } else { "ออกเวรสำเร็จ" };
    Ok(ok_with(message, json!({ "deleted": closed.deleted, "total_duty_minutes": closed.duty_minutes })))
}

#[derive(Deserialize)]
pub struct AdminAddDutyReq {
    pub discord_id: String,
    pub clock_in: String,
    pub clock_out: String,
    pub total_break_minutes: Option<f64>,
    pub duty_type: Option<String>,
    pub notify_title: Option<String>,
    pub notify_message: Option<String>,
}

#[derive(Deserialize)]
pub struct AdminUpdateDutyReq {
    pub id: String,
    pub clock_in: String,
    pub clock_out: String,
    pub total_break_minutes: Option<f64>,
    pub duty_type: Option<String>,
}

#[derive(Deserialize)]
pub struct AdminDeleteDutyReq {
    pub id: String,
}

fn parse_and_validate_duty_window(
    clock_in_raw: &str,
    clock_out_raw: &str,
    break_mins: f64,
) -> Result<(DateTime<Utc>, DateTime<Utc>, f64, i64), AppError> {
    let clock_in = DateTime::parse_from_rfc3339(clock_in_raw.trim())
        .map_err(|_| AppError::BadRequest("รูปแบบเวลาเข้าเวรไม่ถูกต้อง".into()))?
        .with_timezone(&Utc);
    let clock_out = DateTime::parse_from_rfc3339(clock_out_raw.trim())
        .map_err(|_| AppError::BadRequest("รูปแบบเวลาออกเวรไม่ถูกต้อง".into()))?
        .with_timezone(&Utc);
    if clock_out <= clock_in {
        return Err(AppError::BadRequest("เวลาออกเวรต้องอยู่หลังเวลาเข้าเวรเสมอ".into()));
    }
    if !break_mins.is_finite() || break_mins < 0.0 {
        return Err(AppError::BadRequest("เวลาพักเบรกต้องไม่ติดลบ".into()));
    }
    let total_break = round4(break_mins);
    let total_duty = ((clock_out - clock_in).num_seconds() as f64 / 60.0 - total_break).floor() as i64;
    if total_duty <= 0 {
        return Err(AppError::BadRequest("เวลาเข้าเวรสุทธิต้องมากกว่า 0 นาที".into()));
    }
    if total_duty > MAX_MANUAL_DUTY_MINUTES {
        return Err(AppError::BadRequest("ระยะเวลาเวรเกินขอบเขตที่กำหนด".into()));
    }
    Ok((clock_in, clock_out, total_break, total_duty))
}

pub async fn admin_add_duty(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<AdminAddDutyReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let target_id = req.discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุแพทย์ผู้รับเวร".into()));
    }
    let (clock_in, clock_out, total_break, total_duty) = parse_and_validate_duty_window(
        &req.clock_in,
        &req.clock_out,
        req.total_break_minutes.unwrap_or(0.0),
    )?;
    let duty_type = req
        .duty_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("manual_add");
    if duty_type.chars().count() > 100 {
        return Err(AppError::BadRequest("ประเภทเวรต้องไม่เกิน 100 ตัวอักษร".into()));
    }

    st.db
        .insert(
            "duty_logs",
            &json!({
                "discord_id": target_id,
                "status": "completed",
                "clock_in": ts(clock_in),
                "clock_out": ts(clock_out),
                "total_break_minutes": total_break,
                "total_duty_minutes": total_duty,
                "duty_type": duty_type,
                "granted_by": user.discord_id
            }),
        )
        .await?;

    if let (Some(title), Some(message)) = (
        req.notify_title.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        req.notify_message.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    ) {
        let _ = st
            .db
            .insert(
                "notifications",
                &json!({
                    "discord_id": target_id,
                    "title": title,
                    "message": message,
                    "type": "special_duty",
                    "link": "/duty",
                    "created_at": ts(Utc::now())
                }),
            )
            .await;
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "DUTY_ADD",
        "duty_log",
        Some(target_id),
        Some(&json!({ "duty_type": duty_type, "total_duty_minutes": total_duty })),
    )
    .await;

    Ok(ok("บันทึกเวลาเวรสำเร็จ"))
}

pub async fn admin_update_duty(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<AdminUpdateDutyReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสรายการเวร".into()));
    }
    let (clock_in, clock_out, total_break, total_duty) = parse_and_validate_duty_window(
        &req.clock_in,
        &req.clock_out,
        req.total_break_minutes.unwrap_or(0.0),
    )?;
    let duty_type = req
        .duty_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if duty_type.as_deref().is_some_and(|s| s.chars().count() > 100) {
        return Err(AppError::BadRequest("ประเภทเวรต้องไม่เกิน 100 ตัวอักษร".into()));
    }

    let updated = st
        .db
        .update(
            "duty_logs",
            &[("id", eq(id)), ("status", eq("completed"))],
            &json!({
                "clock_in": ts(clock_in),
                "clock_out": ts(clock_out),
                "total_break_minutes": total_break,
                "total_duty_minutes": total_duty,
                "duty_type": duty_type
            }),
        )
        .await?;
    if updated == 0 {
        return Err(AppError::Conflict(
            "ไม่พบประวัติเวรที่เสร็จสิ้นแล้ว (ไม่สามารถแก้ไขเวรที่กำลังปฏิบัติงานอยู่ได้)".into(),
        ));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "DUTY_UPDATE",
        "duty_log",
        Some(id),
        Some(&json!({ "total_duty_minutes": total_duty, "duty_type": duty_type })),
    )
    .await;

    Ok(ok("แก้ไขประวัติเวรสำเร็จ"))
}

pub async fn admin_delete_duty(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<AdminDeleteDutyReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสรายการเวร".into()));
    }

    let deleted = st.db.delete("duty_logs", &[("id", eq(id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบประวัติเวรที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "DUTY_DELETE",
        "duty_log",
        Some(id),
        None,
    )
    .await;

    Ok(ok("ลบประวัติเวรสำเร็จ"))
}
