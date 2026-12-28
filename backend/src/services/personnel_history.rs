use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{is_active_staff_role, normalize_role, ADMIN_ROLES};
use crate::db::{eq, Db};
use crate::duty_logic::ts;
use crate::error::AppError;

#[derive(Deserialize)]
struct PositionNameRow {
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
}
