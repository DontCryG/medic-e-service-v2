use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::{is_active_staff_role, normalize_role, ADMIN_ROLES};
use crate::db::{eq, Db};
use crate::duty_logic::ts;
use crate::error::AppError;

pub const DEFAULT_REHIRE_ROLE: &str = "medic";
pub const DEFAULT_REHIRE_POSITION_NAME: &str = "นักเรียนแพทย์";

#[derive(Deserialize)]
struct PositionNameRow {
    name: String,
}

#[derive(Deserialize)]
struct PositionIdNameRow {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct AdminIdRow {
    discord_id: String,
}

pub struct PersonnelHistoryEntry<'a> {
    pub discord_id: &'a str,
    pub event_type: &'a str,
    pub previous_role: Option<&'a str>,
    pub new_role: Option<&'a str>,
    pub previous_position_id: Option<&'a str>,
    pub previous_position_name: Option<&'a str>,
    pub new_position_id: Option<&'a str>,
    pub new_position_name: Option<&'a str>,
    pub reason: Option<&'a str>,
    pub actor_discord_id: Option<&'a str>,
    pub actor_name: Option<&'a str>,
    pub source_leave_id: Option<&'a str>,
}

pub async fn resolve_position_name(db: &Db, position_id: Option<&str>) -> Option<String> {
    let pid = position_id.map(str::trim).filter(|s| !s.is_empty())?;
    let rows: Vec<PositionNameRow> = db
        .select("positions", &[("select", "name".into()), ("id", eq(pid)), ("limit", "1".into())])
        .await
        .ok()?;
    rows.into_iter().next().map(|r| r.name)
}

pub fn match_position_by_name(
    positions: &[(String, String)],
    target_name: &str,
) -> Option<(String, String)> {
    let target = target_name.trim().to_lowercase();
    positions
        .iter()
        .find(|(_, name)| name.trim().to_lowercase() == target)
        .map(|(id, name)| (id.clone(), name.clone()))
}

pub async fn resolve_position_by_name(
    db: &Db,
    target_name: &str,
) -> Result<(String, String), AppError> {
    let rows: Vec<PositionIdNameRow> = db
        .select("positions", &[("select", "id,name".into())])
        .await?;
    let pairs: Vec<(String, String)> = rows.into_iter().map(|r| (r.id, r.name)).collect();
    match_position_by_name(&pairs, target_name).ok_or_else(|| {
        AppError::BadRequest(format!(
            "ไม่พบตำแหน่ง '{target_name}' ในระบบ กรุณาเพิ่มตำแหน่งนี้ในหน้าตั้งค่าระบบก่อน"
        ))
    })
}

pub async fn record_history(db: &Db, entry: PersonnelHistoryEntry<'_>) -> Result<(), AppError> {
    let clean_reason = entry
        .reason
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let payload = json!({
        "discord_id": entry.discord_id,
        "event_type": entry.event_type,
        "previous_role": entry.previous_role,
        "new_role": entry.new_role,
        "previous_position_id": entry.previous_position_id,
        "previous_position_name": entry.previous_position_name,
        "new_position_id": entry.new_position_id,
        "new_position_name": entry.new_position_name,
        "reason": clean_reason,
        "actor_discord_id": entry.actor_discord_id,
        "actor_name": entry.actor_name,
        "source_leave_id": entry.source_leave_id,
        "created_at": ts(Utc::now()),
    });

    db.insert("personnel_history", &payload).await
}

pub async fn notify_admins(
    db: &Db,
    exclude_discord_id: Option<&str>,
    title: &str,
    message: &str,
    notif_type: &str,
    link: &str,
) {
    let admin_roles_filter = format!("in.({})", ADMIN_ROLES.join(","));
    let Ok(admins) = db
        .select::<AdminIdRow>(
            "users",
            &[("select", "discord_id".into()), ("role", admin_roles_filter)],
        )
        .await
    else {
        return;
    };

    let now = ts(Utc::now());
    let rows: Vec<Value> = admins
        .into_iter()
        .filter(|a| exclude_discord_id.is_none_or(|ex| a.discord_id != ex))
        .map(|a| {
            json!({
                "discord_id": a.discord_id,
                "title": title,
                "message": message,
                "type": notif_type,
                "link": link,
                "created_at": now,
            })
        })
        .collect();

    if !rows.is_empty() {
        let _ = db.insert("notifications", &Value::Array(rows)).await;
    }
}

pub async fn notify_user(
    db: &Db,
    discord_id: &str,
    title: &str,
    message: &str,
    notif_type: &str,
    link: &str,
) {
    let payload = json!({
        "discord_id": discord_id,
        "title": title,
        "message": message,
        "type": notif_type,
        "link": link,
        "created_at": ts(Utc::now()),
    });
    let _ = db.insert("notifications", &payload).await;
}

pub fn classify_admin_update(
    existing_role: &str,
    new_role: &str,
    existing_pos: Option<&str>,
    new_pos: Option<&str>,
) -> Option<&'static str> {
    let prev = normalize_role(existing_role);
    let next = normalize_role(new_role);

    if prev != "resigned" && next == "resigned" {
        return Some("resigned");
    }
    if prev == "resigned" && is_active_staff_role(&next) {
        return Some("rehired");
    }
    if prev == "user" && is_active_staff_role(&next) {
        return Some("approved");
    }
    if prev != next || existing_pos != new_pos {
        return Some("role_changed");
    }
    None
}

pub fn should_reset_on_transition(event_type: Option<&str>) -> bool {
    event_type == Some("rehired")
}

#[derive(Debug, Default, Serialize)]
pub struct OperationalResetSummary {
    pub duty_logs_deleted: usize,
    pub queue_manager_logs_deleted: usize,
    pub leave_requests_deleted: usize,
    pub notifications_deleted: usize,
    pub queue_status_deleted: usize,
    pub accounting_logs_deleted: usize,
    pub inventory_logs_deleted: usize,
}

/// Clears all operational work records for a staff member (duty shifts, queue,
/// queue-manager logs, leave requests, notifications, and legacy logs) while
/// preserving `personnel_history` and the `users` account.
pub async fn reset_user_operational_history(
    db: &Db,
    target_id: &str,
) -> Result<OperationalResetSummary, AppError> {
    let accounting_logs_deleted = db
        .delete_minimal_if_exists("accounting_logs", &[("discord_id", eq(target_id))])
        .await?;
    let inventory_logs_deleted = db
        .delete_minimal_if_exists("inventory_logs", &[("discord_id", eq(target_id))])
        .await?;
    let queue_status_deleted = db
        .delete_minimal("queue_status", &[("discord_id", eq(target_id))])
        .await?;
    let duty_logs_deleted = db
        .delete_minimal("duty_logs", &[("discord_id", eq(target_id))])
        .await?;
    let queue_manager_logs_deleted = db
        .delete_minimal("queue_manager_logs", &[("discord_id", eq(target_id))])
        .await?;
    let leave_requests_deleted = db
        .delete_minimal("leave_requests", &[("discord_id", eq(target_id))])
        .await?;
    let notifications_deleted = db
        .delete_minimal("notifications", &[("discord_id", eq(target_id))])
        .await?;

    if let Err(e) = crate::services::manager::release_managers_if_below_minimum(db).await {
        tracing::warn!("failed to check minimum on-duty doctors after user reset: {e:?}");
    }

    Ok(OperationalResetSummary {
        duty_logs_deleted,
        queue_manager_logs_deleted,
        leave_requests_deleted,
        notifications_deleted,
        queue_status_deleted,
        accounting_logs_deleted,
        inventory_logs_deleted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_admin_update_detects_lifecycle_transitions() {
        assert_eq!(
            classify_admin_update("user", "medic", None, Some("pos-1")),
            Some("approved")
        );
        assert_eq!(
            classify_admin_update("resigned", "medic", None, Some("pos-1")),
            Some("rehired")
        );
        assert_eq!(
            classify_admin_update("medic", "resigned", Some("pos-1"), None),
            Some("resigned")
        );
        assert_eq!(
            classify_admin_update("medic", "admin", Some("pos-1"), Some("pos-2")),
            Some("role_changed")
        );
        assert_eq!(
            classify_admin_update("medic", "medic", Some("pos-1"), Some("pos-2")),
            Some("role_changed")
        );
        assert_eq!(
            classify_admin_update("medic", "medic", Some("pos-1"), Some("pos-1")),
            None
        );
        assert_eq!(
            classify_admin_update("resigned", "resigned", None, None),
            None
        );
    }

    #[test]
    fn operational_reset_only_triggers_on_rehire() {
        assert!(should_reset_on_transition(Some("rehired")));
        assert!(!should_reset_on_transition(Some("approved")));
        assert!(!should_reset_on_transition(Some("resigned")));
        assert!(!should_reset_on_transition(Some("role_changed")));
        assert!(!should_reset_on_transition(None));
    }

    #[test]
    fn match_position_by_name_matches_trimmed_name() {
        let positions = vec![
            ("id-1".into(), "แพทย์".into()),
            ("id-2".into(), " นักเรียนแพทย์ ".into()),
        ];
        assert_eq!(
            match_position_by_name(&positions, "นักเรียนแพทย์"),
            Some(("id-2".into(), " นักเรียนแพทย์ ".into()))
        );
        assert_eq!(match_position_by_name(&positions, "ไม่มี"), None);
    }
}
