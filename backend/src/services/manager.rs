//! Queue-manager ("หมอรันคิว") time logs, minimum on-duty enforcement, and the 2-hour bonus.
use std::collections::HashSet;
use chrono::{DateTime, FixedOffset, TimeDelta, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use tracing::{info, warn};
use crate::db::{eq, gte, Db};
use crate::duty_logic::ts;
use crate::error::AppError;

const BONUS_MINUTES: i64 = 120;
pub const DEFAULT_MIN_DOCTORS_FOR_MANAGER: usize = 3;
pub const SETTING_KEY_MIN_DOCTORS_FOR_MANAGER: &str = "queue_manager_min_doctors";

#[derive(Deserialize)]
pub struct QueueRow {
    pub status: Option<String>,
    pub manager_start_time: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
struct ActiveManagerRow {
    discord_id: String,
    manager_start_time: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
struct DiscordIdRow {
    discord_id: String,
}

#[derive(Deserialize)]
struct SettingValueRow {
    value: Option<String>,
}

#[derive(Deserialize)]
struct DurationRow {
    duration_minutes: Option<i64>,
}

#[derive(Deserialize)]
struct IdRow {
    #[allow(dead_code)]
    id: String,
}

pub fn parse_min_doctors_setting(raw: Option<&str>) -> usize {
    raw.and_then(|s| s.trim().parse::<usize>().ok())
        .filter(|&n| n >= 1)
        .unwrap_or(DEFAULT_MIN_DOCTORS_FOR_MANAGER)
}

pub fn meets_min_doctors_for_manager(on_duty_count: usize, min_required: usize) -> bool {
    on_duty_count >= min_required
}

pub async fn get_min_doctors_for_manager(db: &Db) -> usize {
    let rows: Vec<SettingValueRow> = db
        .select(
            "system_settings",
            &[
                ("select", "value".into()),
                ("key", eq(SETTING_KEY_MIN_DOCTORS_FOR_MANAGER)),
                ("limit", "1".into()),
            ],
        )
        .await
        .unwrap_or_default();

    parse_min_doctors_setting(rows.first().and_then(|r| r.value.as_deref()))
}

/// Counts distinct real staff currently clocked in (`status = 'on_duty'`),
/// excluding doctors on break (`on_break`) and volunteers.
pub async fn count_on_duty_doctors(db: &Db) -> Result<usize, AppError> {
    let rows: Vec<DiscordIdRow> = db
        .select(
            "duty_logs",
            &[("select", "discord_id".into()), ("status", eq("on_duty"))],
        )
        .await?;
    let unique: HashSet<String> = rows.into_iter().map(|r| r.discord_id).collect();
    Ok(unique.len())
}

/// Releases any active queue manager(s) when on-duty doctor count drops below the configured minimum,
/// atomically logging their accrued manager time and sending an in-app notification.
pub async fn release_managers_if_below_minimum(db: &Db) -> Result<usize, AppError> {
    let min_required = get_min_doctors_for_manager(db).await;
    let on_duty_count = count_on_duty_doctors(db).await?;
    if meets_min_doctors_for_manager(on_duty_count, min_required) {
        return Ok(0);
    }

    let managers: Vec<ActiveManagerRow> = db
        .select(
            "queue_status",
            &[
                ("select", "discord_id,manager_start_time".into()),
                ("status", eq("manager")),
            ],
        )
        .await?;

    let mut released = 0;
    let now = Utc::now();

    for m in managers {
        let claimed = db
            .update(
                "queue_status",
                &[("discord_id", eq(&m.discord_id)), ("status", eq("manager"))],
                &json!({
                    "status": Value::Null,
                    "manager_start_time": Value::Null,
                    "updated_at": ts(now)
                }),
            )
            .await?;

        if claimed > 0 {
            released += 1;
            if let Some(start) = m.manager_start_time {
                if let Err(e) = save_manager_history(db, &m.discord_id, start).await {
                    warn!("could not save auto-released manager history for {}: {e:?}", m.discord_id);
                }
            }

            let _ = db
                .insert(
                    "notifications",
                    &json!({
                        "discord_id": m.discord_id,
                        "title": "สิ้นสุดการเป็นผู้จัดการคิวอัตโนมัติ",
                        "message": format!(
                            "จำนวนแพทย์เข้าเวรเหลือ {on_duty_count} คน (ต่ำกว่าเกณฑ์ขั้นต่ำ {min_required} คน) ระบบได้ปลดสถานะผู้จัดการคิวและบันทึกเวลาสะสมให้เรียบร้อยแล้ว"
                        ),
                        "type": "queue_manager",
                        "link": "/queue",
                        "created_at": ts(now)
                    }),
                )
                .await;

            info!(
                "📋 [Queue] Auto-released manager {} (on_duty={on_duty_count} < min={min_required})",
                m.discord_id
            );
        }
    }

    Ok(released)
}

/// "Today" means today in Thailand, whatever time zone the server runs in.
fn bangkok_day_start(now: DateTime<Utc>) -> DateTime<Utc> {
    let bkk = FixedOffset::east_opt(7 * 3600).unwrap();
    now.with_timezone(&bkk)
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_local_timezone(bkk)
        .unwrap()
        .with_timezone(&Utc)
}

pub async fn save_manager_history(db: &Db, discord_id: &str, start: DateTime<Utc>) -> Result<(), AppError> {
    let end = Utc::now();
    let minutes = (end - start).num_minutes();
    if minutes <= 0 {
        return Ok(());
    }

    db.insert(
        "queue_manager_logs",
        &json!({ "discord_id": discord_id, "start_time": ts(start), "end_time": ts(end), "duration_minutes": minutes }),
    )
    .await?;

    let day_start = ts(bangkok_day_start(end));
    let today: Vec<DurationRow> = db
        .select(
            "queue_manager_logs",
            &[
                ("select", "duration_minutes".into()),
                ("discord_id", eq(discord_id)),
                ("start_time", gte(&day_start)),
            ],
        )
        .await?;
    let total: i64 = today.iter().filter_map(|r| r.duration_minutes).sum();

    // Grant +2h duty at most once per Bangkok day when today's manager time reaches 2 hours.
    if total - minutes < BONUS_MINUTES && total >= BONUS_MINUTES {
        let existing_bonus: Vec<IdRow> = db
            .select(
                "duty_logs",
                &[
                    ("select", "id".into()),
                    ("discord_id", eq(discord_id)),
                    ("duty_type", eq("queue_manager_bonus")),
                    ("clock_in", gte(&day_start)),
                    ("limit", "1".into()),
                ],
            )
            .await?;

        if existing_bonus.is_empty() {
            match db
                .insert(
                    "duty_logs",
                    &json!({
                        "discord_id": discord_id,
                        "status": "completed",
                        "clock_in": ts(end),
                        "clock_out": ts(end + TimeDelta::minutes(BONUS_MINUTES)),
                        "total_break_minutes": 0,
                        "total_duty_minutes": BONUS_MINUTES,
                        "duty_type": "queue_manager_bonus",
                        "granted_by": "system"
                    }),
                )
                .await
            {
                Ok(()) | Err(AppError::Conflict(_)) => {}
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}

/// Removes a doctor from the queue. Atomically claims the manager transition
/// BEFORE recording history so two concurrent callers cannot double-log.
pub async fn clear_queue_for(db: &Db, discord_id: &str) -> Result<(), AppError> {
    let rows: Vec<QueueRow> = db
        .select(
            "queue_status",
            &[("select", "status,manager_start_time".into()), ("discord_id", eq(discord_id))],
        )
        .await?;
    if let Some(row) = rows.first() {
        if let (Some("manager"), Some(start)) = (row.status.as_deref(), row.manager_start_time) {
            let claimed = db
                .update(
                    "queue_status",
                    &[("discord_id", eq(discord_id)), ("status", eq("manager"))],
                    &json!({
                        "status": Value::Null,
                        "manager_start_time": Value::Null,
                        "updated_at": ts(Utc::now())
                    }),
                )
                .await?;
            if claimed > 0 {
                // Losing a log is bad, but it must not block leaving the queue.
                if let Err(e) = save_manager_history(db, discord_id, start).await {
                    warn!("could not save manager history for {discord_id}: {e:?}");
                }
            }
        }
        db.delete("queue_status", &[("discord_id", eq(discord_id))]).await?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn min_doctors_setting_parsing_and_threshold_checks() {
        assert_eq!(parse_min_doctors_setting(None), 3);
        assert_eq!(parse_min_doctors_setting(Some("")), 3);
        assert_eq!(parse_min_doctors_setting(Some("0")), 3);
        assert_eq!(parse_min_doctors_setting(Some("-2")), 3);
        assert_eq!(parse_min_doctors_setting(Some("abc")), 3);
        assert_eq!(parse_min_doctors_setting(Some(" 4 ")), 4);
        assert_eq!(parse_min_doctors_setting(Some("1")), 1);

        assert!(!meets_min_doctors_for_manager(0, 3));
        assert!(!meets_min_doctors_for_manager(1, 3));
        assert!(!meets_min_doctors_for_manager(2, 3));
        assert!(meets_min_doctors_for_manager(3, 3));
        assert!(meets_min_doctors_for_manager(5, 3));
    }
}
