use std::collections::{HashMap, HashSet};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::db::{self, Db};
use crate::duty_logic::{bangkok_date_key, parse_bangkok_range, ts, MAX_REPORT_RANGE_DAYS};
use crate::error::AppError;

#[derive(Debug, Clone, Deserialize)]
pub struct PositionInfo {
    pub name: Option<String>,
    pub rank: Option<i32>,
    pub ic_rate: Option<i64>,
    pub oc_rate: Option<i64>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct UserRow {
    pub discord_id: String,
    pub ic_name: Option<String>,
    pub role: Option<String>,
    pub positions: Option<PositionInfo>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct DutyLogRow {
    pub id: String,
    pub discord_id: String,
    pub clock_in: DateTime<Utc>,
    pub clock_out: Option<DateTime<Utc>>,
    pub total_duty_minutes: Option<i64>,
    pub duty_type: Option<String>,
    pub status: Option<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct LeaveRow {
    pub id: Option<String>,
    pub discord_id: String,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct QueueManagerRow {
    pub id: String,
    pub discord_id: String,
    pub start_time: DateTime<Utc>,
    pub duration_minutes: Option<i64>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct SettingRow {
    pub key: String,
    pub value: Option<String>,
    pub r#type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SalaryResult {
    pub discord_id: String,
    pub ic_name: String,
    pub position_name: String,
    pub rank: i32,
    pub total_hours: f64,
    pub total_minutes: i64,
    pub ic_salary: i64,
    pub oc_points: i64,
    pub oc_money: i64,
    pub gacha_ic: i64,
    pub agency_gacha: i64,
    pub gacha_promote: i64,
    pub gacha_premium: i64,
    pub coins: i64,
    pub story_count: i64,
    pub story_money: i64,
    pub mentor_money: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SalarySummaryResponse {
    pub results: Vec<SalaryResult>,
    pub total_budget: i64,
    pub total_duty_hours: f64,
    pub total_oc_money: i64,
    pub active_doctors: usize,
    pub total_doctors: usize,
}

/// Fallback rates based on rank
fn fallback_rates_for_rank(rank: i32) -> (i64, i64) {
    match rank {
        1 => (70_000, 25), // ผู้อำนวยการ
        2 => (70_000, 25), // รองผู้อำนวยการ
        3 => (60_000, 15), // แพทย์ชำนาญการ
        4 => (55_000, 10), // แพทย์ทั่วไป
        5 => (55_000, 10), // พยาบาล
        6 => (50_000, 0),  // นักศึกษาแพทย์
        _ => (50_000, 0),
    }
}

pub async fn calculate_payroll(
    db: &Db,
    start_date: &str,
    end_date: &str,
) -> Result<SalarySummaryResponse, AppError> {
    let (start_dt, end_dt) = parse_bangkok_range(start_date, end_date, MAX_REPORT_RANGE_DAYS)
        .map_err(AppError::BadRequest)?;
    let start_ts = ts(start_dt);
    let end_ts = ts(end_dt);
    let start_day = bangkok_date_key(start_dt);
    let end_day = bangkok_date_key(end_dt);

    // 1. Fetch Users with Positions
    let users: Vec<UserRow> = db
        .select_all(
            "users",
            &[
                ("select", "discord_id,ic_name,role,positions(name,rank,oc_rate,ic_rate)".into()),
                ("role", db::not_in("user,resigned")),
                ("order", "discord_id.asc".into()),
            ],
        )
        .await?;

    // 2. Fetch System Settings
    let settings_rows: Vec<SettingRow> = db.select("system_settings", &[]).await?;
    let mut settings: HashMap<String, f64> = HashMap::new();
    for s in settings_rows {
        if let Some(val_str) = s.value {
            if let Ok(num) = val_str.parse::<f64>() {
                settings.insert(s.key, num);
            }
        }
    }

    // 3. Fetch Completed Duty Logs
    let duty_logs: Vec<DutyLogRow> = db
        .select_all(
            "duty_logs",
            &[
                ("select", "id,discord_id,clock_in,clock_out,total_duty_minutes,duty_type,status".into()),
                ("status", db::eq("completed")),
                ("clock_in", db::gte(&start_ts)),
                ("clock_in", db::lte(&end_ts)),
            ],
        )
        .await?;

    // 4. Fetch Overlapping Leave Requests (any leave intersecting [start_day, end_day])
    let leave_logs: Vec<LeaveRow> = db
        .select_all(
            "leave_requests",
            &[
                ("select", "id,discord_id,start_date,end_date,status".into()),
                ("start_date", db::lte(&end_day)),
                ("end_date", db::gte(&start_day)),
            ],
        )
        .await?;

    // 5. Fetch Queue Manager Logs
    let qm_logs: Vec<QueueManagerRow> = db
        .select_all(
            "queue_manager_logs",
            &[
                ("select", "id,discord_id,start_time,duration_minutes".into()),
                ("start_time", db::gte(&start_ts)),
                ("start_time", db::lte(&end_ts)),
            ],
        )
        .await?;

    Ok(compute_payroll_summary(&users, &duty_logs, &leave_logs, &qm_logs, &settings))
}

pub fn compute_payroll_summary(
    users: &[UserRow],
    duty_logs: &[DutyLogRow],
    leave_logs: &[LeaveRow],
    qm_logs: &[QueueManagerRow],
    settings: &HashMap<String, f64>,
) -> SalarySummaryResponse {
    // Group completed duty logs by discord_id
    let mut user_duty_logs: HashMap<String, Vec<&DutyLogRow>> = HashMap::new();
    for log in duty_logs {
        if log.status.as_deref().unwrap_or("completed") != "completed" {
            continue;
        }
        user_duty_logs.entry(log.discord_id.clone()).or_default().push(log);
    }

    // Group leave requests by discord_id
    let mut user_leaves: HashMap<String, Vec<&LeaveRow>> = HashMap::new();
    for l in leave_logs {
        user_leaves.entry(l.discord_id.clone()).or_default().push(l);
    }

    // Group queue manager logs by discord_id
    let mut user_qm_logs: HashMap<String, Vec<&QueueManagerRow>> = HashMap::new();
    for qm in qm_logs {
        user_qm_logs.entry(qm.discord_id.clone()).or_default().push(qm);
    }

    let bonus_7day_hours = settings.get("bonus_7day_hours").copied().unwrap_or(3.0) as i64;
    let qm_min_mins = settings.get("queue_bonus_min_minutes").copied().unwrap_or(120.0) as i64;
    let qm_bonus_hours = settings.get("queue_bonus_hours").copied().unwrap_or(2.0) as i64;
    let mentor_rate = settings.get("mentor_reward_amount").copied().unwrap_or(500_000.0) as i64;

    let mut pooled_gacha_ic: i64 = 0;
    let mut pooled_coins: i64 = 0;
    let mut active_users_count: usize = 0;

    let mut results: Vec<SalaryResult> = Vec::with_capacity(users.len());

    for user in users {
        let logs = user_duty_logs.get(&user.discord_id).cloned().unwrap_or_default();

        let mut total_minutes: i64 = logs.iter().map(|l| l.total_duty_minutes.unwrap_or(0)).sum();

        // Track days already credited via materialized `queue_manager_bonus` duty_logs rows so we never double-count
        let mut qm_bonus_days_credited: HashSet<String> = HashSet::new();
        let mut days_worked = HashSet::new();
        for l in &logs {
            let day_key = bangkok_date_key(l.clock_in);
            if l.duty_type.as_deref() == Some("queue_manager_bonus") {
                qm_bonus_days_credited.insert(day_key.clone());
            }
            days_worked.insert(day_key);
        }

        let has_approved_leave = user_leaves
            .get(&user.discord_id)
            .map(|leaves| leaves.iter().any(|l| l.status.as_deref() == Some("approved")))
            .unwrap_or(false);

        if days_worked.len() >= 7 && !has_approved_leave {
            total_minutes += bonus_7day_hours * 60;
        }

        // Queue Manager bonus: +2h per Bangkok day reaching >= 120 mins, ONLY if not already credited in duty_logs
        if let Some(user_qm) = user_qm_logs.get(&user.discord_id) {
            let mut qm_daily_mins: HashMap<String, i64> = HashMap::new();
            for qm in user_qm {
                let day_key = bangkok_date_key(qm.start_time);
                *qm_daily_mins.entry(day_key).or_insert(0) += qm.duration_minutes.unwrap_or(0);
            }
            for (day_key, mins) in qm_daily_mins {
                if mins >= qm_min_mins && !qm_bonus_days_credited.contains(&day_key) {
                    total_minutes += qm_bonus_hours * 60;
                }
            }
        }

        let total_hours = (total_minutes / 60) as f64;
        let total_hours_int = total_minutes / 60;

        let rank = user.positions.as_ref().and_then(|p| p.rank).unwrap_or(99);
        let (default_ic, default_oc) = fallback_rates_for_rank(rank);

        let ic_rate = user
            .positions
            .as_ref()
            .and_then(|p| p.ic_rate)
            .filter(|&r| r > 0)
            .unwrap_or(default_ic);

        let oc_rate = user
            .positions
            .as_ref()
            .and_then(|p| p.oc_rate)
            .unwrap_or(default_oc);

        let ic_salary = ic_rate * total_hours_int;
        let oc_points = (total_hours_int - 27).max(0);
        let oc_money = oc_points * oc_rate;

        let mut mentor_money: i64 = 0;
        for l in &logs {
            if l.duty_type.as_deref() == Some("mentor") {
                mentor_money += mentor_rate;
            }
        }

        let mut gacha_ic: i64 = 0;
        let mut agency_gacha: i64 = 0;
        let mut gacha_promote: i64 = 0;
        let mut gacha_premium: i64 = 0;
        let mut coins: i64 = 0;

        if total_hours_int >= 20 {
            gacha_ic = settings.get("reward_20h_gacha_ic").copied().unwrap_or(20.0) as i64;
            coins = settings.get("reward_20h_coins").copied().unwrap_or(20.0) as i64;
            gacha_premium = settings.get("reward_20h_gacha_premium").copied().unwrap_or(3.0) as i64;
            agency_gacha = settings.get("reward_20h_agency_gacha").copied().unwrap_or(50.0) as i64;
        } else if total_hours_int > 0 {
            gacha_ic = settings.get("reward_1h_gacha_ic").copied().unwrap_or(10.0) as i64;
            coins = settings.get("reward_1h_coins").copied().unwrap_or(5.0) as i64;
            let agency_base = settings.get("reward_agency_base_hours").copied().unwrap_or(10.0) as i64;
            let agency_mult = settings.get("reward_agency_multiplier").copied().unwrap_or(5.0) as i64;
            if total_hours_int > agency_base {
                agency_gacha = (total_hours_int - agency_base) * agency_mult;
            }
        } else {
            // Absent
            pooled_gacha_ic += 10;
            pooled_coins += 5;
        }

        // Gacha Promote (21-30 hours)
        if total_hours_int >= 21 {
            let promote_table: [(i64, i64); 10] = [
                (21, 30), (22, 40), (23, 50), (24, 60), (25, 70),
                (26, 80), (27, 100), (28, 120), (29, 150), (30, 180),
            ];
            for &(h, reward) in &promote_table {
                if total_hours_int >= h {
                    gacha_promote += reward;
                }
            }
        }

        if total_hours_int > 0 {
            active_users_count += 1;
        }

        results.push(SalaryResult {
            discord_id: user.discord_id.clone(),
            ic_name: user.ic_name.clone().unwrap_or_else(|| "Unknown".to_string()),
            position_name: user
                .positions
                .as_ref()
                .and_then(|p| p.name.clone())
                .unwrap_or_else(|| "แพทย์ทั่วไป".to_string()),
            rank,
            total_hours,
            total_minutes,
            ic_salary,
            oc_points,
            oc_money,
            gacha_ic,
            agency_gacha,
            gacha_promote,
            gacha_premium,
            coins,
            story_count: 0,
            story_money: 0,
            mentor_money,
        });
    }

    // Distribute pooled items among active doctors
    if active_users_count > 0 {
        let pool_ic_per_user = pooled_gacha_ic / active_users_count as i64;
        let pool_coins_per_user = pooled_coins / active_users_count as i64;
        for res in &mut results {
            if res.total_hours > 0.0 {
                res.gacha_ic += pool_ic_per_user;
                res.coins += pool_coins_per_user;
            }
        }
    }

    // Sort by Rank ascending, then by total_hours descending
    results.sort_by(|a, b| {
        a.rank
            .cmp(&b.rank)
            .then_with(|| b.total_hours.partial_cmp(&a.total_hours).unwrap_or(std::cmp::Ordering::Equal))
    });

    let total_budget: i64 = results.iter().map(|r| r.ic_salary).sum();
    let total_duty_hours: f64 = results.iter().map(|r| r.total_hours).sum();
    let total_oc_money: i64 = results.iter().map(|r| r.oc_money).sum();
    let total_doctors = results.len();

    SalarySummaryResponse {
        results,
        total_budget,
        total_duty_hours,
        total_oc_money,
        active_doctors: active_users_count,
        total_doctors,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_user() -> UserRow {
        UserRow {
            discord_id: "111111111111111111".into(),
            ic_name: Some("Dr. Test".into()),
            role: Some("medic".into()),
            positions: Some(PositionInfo {
                name: Some("แพทย์ทั่วไป".into()),
                rank: Some(4),
                ic_rate: Some(55_000),
                oc_rate: Some(10),
            }),
        }
    }

    #[test]
    fn payroll_does_not_double_count_queue_manager_bonus() {
        let users = vec![sample_user()];
        let duty_logs = vec![
            DutyLogRow {
                id: "1".into(),
                discord_id: "111111111111111111".into(),
                clock_in: "2026-11-23T05:00:00Z".parse().unwrap(),
                clock_out: Some("2026-11-23T07:00:00Z".parse().unwrap()),
                total_duty_minutes: Some(120),
                duty_type: Some("normal".into()),
                status: Some("completed".into()),
            },
            DutyLogRow {
                id: "2".into(),
                discord_id: "111111111111111111".into(),
                clock_in: "2026-11-23T07:00:00Z".parse().unwrap(),
                clock_out: Some("2026-11-23T09:00:00Z".parse().unwrap()),
                total_duty_minutes: Some(120),
                duty_type: Some("queue_manager_bonus".into()),
                status: Some("completed".into()),
            },
        ];
        let qm_logs = vec![QueueManagerRow {
            id: "q1".into(),
            discord_id: "111111111111111111".into(),
            start_time: "2026-11-23T05:00:00Z".parse().unwrap(),
            duration_minutes: Some(120),
        }];

        let summary = compute_payroll_summary(&users, &duty_logs, &[], &qm_logs, &HashMap::new());
        // 120m normal + 120m bonus = 240m (4h), NOT 360m (6h)
        assert_eq!(summary.results[0].total_minutes, 240);
        assert_eq!(summary.results[0].total_hours, 4.0);
    }

    #[test]
    fn payroll_uses_bangkok_calendar_days_and_ignores_non_completed_logs() {
        let users = vec![sample_user()];
        // 6 distinct Bangkok days + a duplicate Bangkok day (2026-11-27T18:00Z = Nov 28 01:00 BKK and 2026-11-28T13:00Z = Nov 28 20:00 BKK)
        // plus 1 non-completed on_duty log on a 7th day that must be ignored
        let duty_logs = vec![
            ("d1", "2026-11-22T05:00:00Z", "completed", 60),
            ("d2", "2026-11-23T05:00:00Z", "completed", 60),
            ("d3", "2026-11-24T05:00:00Z", "completed", 60),
            ("d4", "2026-11-25T05:00:00Z", "completed", 60),
            ("d5", "2026-11-26T05:00:00Z", "completed", 60),
            ("d6a", "2026-11-27T18:00:00Z", "completed", 60), // Nov 28 01:00 BKK
            ("d6b", "2026-11-28T13:00:00Z", "completed", 60), // Nov 28 20:00 BKK (same Thai day!)
            ("d7_open", "2026-11-29T05:00:00Z", "on_duty", 0), // must be ignored!
        ]
        .into_iter()
        .map(|(id, ts, status, mins)| DutyLogRow {
            id: id.into(),
            discord_id: "111111111111111111".into(),
            clock_in: ts.parse().unwrap(),
            clock_out: None,
            total_duty_minutes: Some(mins),
            duty_type: Some("normal".into()),
            status: Some(status.into()),
        })
        .collect::<Vec<_>>();

        let summary = compute_payroll_summary(&users, &duty_logs, &[], &[], &HashMap::new());
        // Only 6 distinct Bangkok completed days -> NO 7-day (+180m) bonus; total = 7 * 60 = 420m
        assert_eq!(summary.results[0].total_minutes, 420);
    }
}
