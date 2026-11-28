//! Queue-manager ("หมอรันคิว") time logs and the 2-hour bonus.
use chrono::{DateTime, FixedOffset, TimeDelta, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use tracing::warn;
use crate::db::{eq, gte, Db};
use crate::duty_logic::ts;
use crate::error::AppError;

const BONUS_MINUTES: i64 = 120;

#[derive(Deserialize)]
pub struct QueueRow {
    pub status: Option<String>,
    pub manager_start_time: Option<DateTime<Utc>>,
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
