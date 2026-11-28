use std::sync::Arc;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::db;
use crate::duty_logic::{bangkok_date_key, parse_bangkok_range, ts, MAX_REPORT_RANGE_DAYS};
use crate::error::AppError;
use crate::services::audit::log_action;
use crate::services::discord::notify_leave_event;
use crate::state::AppState;

pub fn is_valid_leave_type(leave_type: &str) -> bool {
    matches!(leave_type, "leave" | "vacation" | "resign")
}

pub fn can_delete_leave(leave: &LeaveRecord, user_id: &str, is_admin: bool) -> Result<(), AppError> {
    if is_admin {
        return Ok(());
    }
    if leave.discord_id != user_id {
        return Err(AppError::Forbidden);
    }
    if leave.status.as_deref() != Some("pending") {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeaveRecord {
    pub id: String,
    pub discord_id: String,
    pub leave_type: String,
    pub start_date: String,
    pub end_date: String,
    pub reason: String,
    pub status: Option<String>,
    pub approved_by: Option<String>,
    pub admin_comment: Option<String>,
    pub created_at: Option<String>,
}

pub async fn submit_leave(
    st: Arc<AppState>,
    discord_id: &str,
    user_name: &str,
    leave_type: &str,
    start_str: &str,
    end_str: &str,
    reason: &str,
) -> Result<(), AppError> {
    if !is_valid_leave_type(leave_type) {
        return Err(AppError::BadRequest("ประเภทการลาไม่ถูกต้อง".into()));
    }
    let reason = reason.trim();
    if reason.is_empty() || reason.chars().count() > 1000 {
        return Err(AppError::BadRequest("กรุณาระบุเหตุผลไม่เกิน 1,000 ตัวอักษร".into()));
    }

    let (start_dt, end_dt) = parse_bangkok_range(start_str, end_str, MAX_REPORT_RANGE_DAYS)
        .map_err(AppError::BadRequest)?;
    let start_day = bangkok_date_key(start_dt);
    let end_day = bangkok_date_key(end_dt);

    // 1. Overlapping leave check: look for pending or approved leaves for this user
    let existing_leaves: Vec<LeaveRecord> = st
        .db
        .select(
            "leave_requests",
            &[
                ("discord_id", db::eq(discord_id)),
                ("status", db::neq("rejected")),
                ("start_date", db::lte(&end_day)),
                ("end_date", db::gte(&start_day)),
            ],
        )
        .await?;

    if !existing_leaves.is_empty() {
        return Err(AppError::Conflict("คุณมีคำขอลาที่ทับซ้อนกับช่วงเวลานี้อยู่แล้ว".into()));
    }

    let now = Utc::now();
    let body = json!({
        "discord_id": discord_id,
        "leave_type": leave_type,
        "start_date": start_day,
        "end_date": end_day,
        "reason": reason,
        "status": "pending",
        "created_at": ts(now)
    });

    st.db.insert("leave_requests", &body).await?;

    // 2. Notify active admins individually in notifications table
    let leave_label = match leave_type {
        "vacation" => "พักร้อน",
        "resign" => "ลาออก",
        _ => "ลากิจ",
    };
    #[derive(Deserialize)]
    struct AdminRow {
        discord_id: String,
    }
    let admin_roles_filter = format!("in.({})", crate::auth::ADMIN_ROLES.join(","));
    if let Ok(admins) = st
        .db
        .select::<AdminRow>(
            "users",
            &[("select", "discord_id".into()), ("role", admin_roles_filter)],
        )
        .await
    {
        let notif_rows: Vec<serde_json::Value> = admins
            .into_iter()
            .filter(|a| a.discord_id != discord_id)
            .map(|a| {
                json!({
                    "discord_id": a.discord_id,
                    "title": "ใบลาใหม่ (รออนุมัติ)",
                    "message": format!("คุณ {user_name} ยื่นใบลา{leave_label} เหตุผล: {reason}"),
                    "type": "leave_request",
                    "link": "/leave",
                    "created_at": ts(now)
                })
            })
            .collect();
        if !notif_rows.is_empty() {
            let _ = st.db.insert("notifications", &serde_json::Value::Array(notif_rows)).await;
        }
    }

    // 3. Discord Webhook Notification
    notify_leave_event(
        Arc::clone(&st),
        format!("📋 ยื่นใบลาใหม่ ({leave_label})"),
        format!("**แพทย์:** {user_name} (<@{discord_id}>)\n**ช่วงเวลา:** {start_str} ถึง {end_str}\n**เหตุผล:** {reason}"),
        15844367, // Gold/Orange
    );

    // 4. Audit Log
    log_action(
        &st.db,
        discord_id,
        Some(user_name),
        "LEAVE_REQUEST",
        "leave_request",
        None,
        Some(&json!({
            "leave_type": leave_type,
            "start_date": start_str,
            "end_date": end_str,
            "reason": reason
        })),
    ).await;

    Ok(())
}

pub async fn review_leave(
    st: Arc<AppState>,
    admin_id: &str,
    admin_name: &str,
    request_id: &str,
    new_status: &str,
    admin_comment: Option<&str>,
) -> Result<(), AppError> {
    if new_status != "approved" && new_status != "rejected" {
        return Err(AppError::BadRequest("สถานะต้องเป็น approved หรือ rejected".into()));
    }

    let existing: Vec<LeaveRecord> = st
        .db
        .select("leave_requests", &[("id", db::eq(request_id))])
        .await?;

    let leave = match existing.first() {
        Some(l) => l,
        None => return Err(AppError::BadRequest("ไม่พบใบลาที่ระบุ".into())),
    };

    if leave.discord_id == admin_id {
        return Err(AppError::Forbidden);
    }
    if leave.status.as_deref() != Some("pending") {
        return Err(AppError::Conflict("ใบลานี้ได้รับการพิจารณาไปแล้ว".into()));
    }

    let now = Utc::now();
    let update_body = json!({
        "status": new_status,
        "approved_by": admin_name,
        "admin_comment": admin_comment,
    });

    let updated = st
        .db
        .update(
            "leave_requests",
            &[("id", db::eq(request_id)), ("status", db::eq("pending"))],
            &update_body,
        )
        .await?;
    if updated == 0 {
        return Err(AppError::Conflict("ใบลานี้ได้รับการพิจารณาไปแล้ว".into()));
    }

    // Revoke active role immediately when a resignation request is approved
    if new_status == "approved" && leave.leave_type == "resign" {
        let resign_body = json!({
            "role": "resigned",
            "position_id": serde_json::Value::Null
        });
        st.db
            .update("users", &[("discord_id", db::eq(&leave.discord_id))], &resign_body)
            .await?;
        st.auth_cache.invalidate_discord_id(&leave.discord_id).await;
    }

    // In-app notification to requester
    let notif_title = if new_status == "approved" {
        "ใบลาของคุณได้รับการอนุมัติแล้ว"
    } else {
        "ใบลาของคุณไม่ได้รับการอนุมัติ"
    };

    let notif_msg = if new_status == "approved" {
        format!("คำขอลาของคุณได้รับการอนุมัติโดย {admin_name} เรียบร้อยแล้ว")
    } else {
        format!(
            "คำขอลาของคุณถูกปฏิเสธโดย {admin_name}{}",
            admin_comment.map(|c| format!(" (เหตุผล: {c})")).unwrap_or_default()
        )
    };

    let notif_body = json!({
        "discord_id": leave.discord_id,
        "title": notif_title,
        "message": notif_msg,
        "type": "leave_result",
        "link": "/leave",
        "created_at": ts(now)
    });
    let _ = st.db.insert("notifications", &notif_body).await;

    // Discord Announcement
    let (status_label, color) = if new_status == "approved" {
        ("อนุมัติแล้ว", 3066993) // Green
    } else {
        ("ปฏิเสธ", 15158332) // Red
    };

    notify_leave_event(
        Arc::clone(&st),
        format!("⚖️ ผลการพิจารณาใบลา ({status_label})"),
        format!(
            "**แพทย์:** <@{}>\n**ผลการพิจารณา:** {}\n**ผู้พิจารณา:** {admin_name}{}",
            leave.discord_id,
            status_label,
            admin_comment.map(|c| format!("\n**หมายเหตุ:** {c}")).unwrap_or_default()
        ),
        color,
    );

    // Audit Trail
    let audit_action = if new_status == "approved" { "LEAVE_APPROVE" } else { "LEAVE_REJECT" };
    log_action(
        &st.db,
        admin_id,
        Some(admin_name),
        audit_action,
        "leave_request",
        Some(request_id),
        Some(&json!({
            "target_user": leave.discord_id,
            "status": new_status,
            "comment": admin_comment
        })),
    ).await;

    Ok(())
}

pub async fn delete_leave(
    st: Arc<AppState>,
    user_id: &str,
    user_name: &str,
    is_admin: bool,
    request_id: &str,
) -> Result<(), AppError> {
    let existing: Vec<LeaveRecord> = st
        .db
        .select("leave_requests", &[("id", db::eq(request_id))])
        .await?;

    let leave = match existing.first() {
        Some(l) => l,
        None => return Err(AppError::BadRequest("ไม่พบใบลาที่ระบุ".into())),
    };

    can_delete_leave(leave, user_id, is_admin)?;

    if is_admin {
        st.db.delete("leave_requests", &[("id", db::eq(request_id))]).await?;
    } else {
        let deleted = st
            .db
            .delete(
                "leave_requests",
                &[("id", db::eq(request_id)), ("status", db::eq("pending"))],
            )
            .await?;
        if deleted == 0 {
            return Err(AppError::Conflict("ไม่สามารถลบใบลาที่พิจารณาแล้วได้".into()));
        }
    }

    log_action(
        &st.db,
        user_id,
        Some(user_name),
        "LEAVE_DELETE",
        "leave_request",
        Some(request_id),
        Some(&json!({ "deleted_leave_user": leave.discord_id })),
    ).await;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_leave_type_allows_only_known_types() {
        assert!(is_valid_leave_type("leave"));
        assert!(is_valid_leave_type("vacation"));
        assert!(is_valid_leave_type("resign"));
        assert!(!is_valid_leave_type("sick"));
        assert!(!is_valid_leave_type(""));
        assert!(!is_valid_leave_type("admin_override"));
    }

    #[test]
    fn non_admin_can_only_delete_own_pending_leave() {
        let approved = LeaveRecord {
            id: "1".into(),
            discord_id: "111".into(),
            leave_type: "leave".into(),
            start_date: "2026-11-20".into(),
            end_date: "2026-11-21".into(),
            reason: "errand".into(),
            status: Some("approved".into()),
            approved_by: Some("Boss".into()),
            admin_comment: None,
            created_at: None,
        };
        let pending = LeaveRecord { status: Some("pending".into()), ..approved.clone() };

        assert!(can_delete_leave(&approved, "111", false).is_err());
        assert!(can_delete_leave(&pending, "111", false).is_ok());
        assert!(can_delete_leave(&pending, "222", false).is_err());
        assert!(can_delete_leave(&approved, "999", true).is_ok());
    }
}
