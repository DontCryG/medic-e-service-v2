//! Pure duty-time math. No I/O, so it is easy to test.
use chrono::{DateTime, FixedOffset, SecondsFormat, TimeDelta, TimeZone, Utc};

pub const MAX_BREAK_MINUTES: i64 = 15;
pub const MAX_REPORT_RANGE_DAYS: i64 = 366;

pub fn max_break() -> TimeDelta {
    TimeDelta::minutes(MAX_BREAK_MINUTES)
}

pub fn bangkok_tz() -> FixedOffset {
    FixedOffset::east_opt(7 * 3600).expect("valid UTC+7 offset")
}

/// Returns YYYY-MM-DD in Asia/Bangkok (+07:00).
pub fn bangkok_date_key(t: DateTime<Utc>) -> String {
    t.with_timezone(&bangkok_tz()).format("%Y-%m-%d").to_string()
}

/// Timestamp format Supabase accepts in URLs ("Z" instead of "+00:00").
pub fn ts(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Parses a start/end range where date-only values ("YYYY-MM-DD") are treated as full Bangkok days
/// (start = 00:00:00+07:00, end = 23:59:59.999+07:00), and validates span bounds.
pub fn parse_bangkok_range(
    start_str: &str,
    end_str: &str,
    max_days: i64,
) -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    let parse_bound = |raw: &str, is_end: bool| -> Option<DateTime<Utc>> {
        let trimmed = raw.trim();
        if let Ok(d) = chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") {
            let ndt = if is_end {
                d.and_hms_milli_opt(23, 59, 59, 999)?
            } else {
                d.and_hms_opt(0, 0, 0)?
            };
            return bangkok_tz().from_local_datetime(&ndt).single().map(|dt| dt.with_timezone(&Utc));
        }
        trimmed.parse::<DateTime<Utc>>().ok()
    };

    let start_dt = parse_bound(start_str, false)
        .ok_or_else(|| "รูปแบบ start_date ไม่ถูกต้อง".to_string())?;
    let end_dt = parse_bound(end_str, true)
        .ok_or_else(|| "รูปแบบ end_date ไม่ถูกต้อง".to_string())?;

    if start_dt > end_dt {
        return Err("วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด".to_string());
    }
    if end_dt.signed_duration_since(start_dt).num_days() > max_days {
        return Err(format!("ช่วงวันที่ต้องไม่เกิน {max_days} วัน"));
    }

    Ok((start_dt, end_dt))
}

/// Validates date range inputs to prevent reversed windows or unbounded CPU/DB DoS.
pub fn validate_date_range(
    start_str: &str,
    end_str: &str,
    max_days: i64,
) -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    parse_bangkok_range(start_str, end_str, max_days)
}

pub fn round4(x: f64) -> f64 {
    (x * 10000.0).round() / 10000.0
}

/// Exact minutes between two times (fractional, never negative).
pub fn minutes(from: DateTime<Utc>, to: DateTime<Utc>) -> f64 {
    (to - from).num_milliseconds().max(0) as f64 / 60000.0
}

/// Final numbers when a session ends at `at`.
/// `break_since` is set when the doctor is on break right now; the effective close time is clamped
/// to `break_since + 15m` so over-limit break time can never be credited as paid duty.
/// Returns (total_break_minutes, total_duty_minutes).
pub fn close(clock_in: DateTime<Utc>, prev_break: f64, break_since: Option<DateTime<Utc>>, at: DateTime<Utc>) -> (f64, i64) {
    let (effective_at, current) = match break_since {
        Some(b) => {
            let eff = at.min(b + max_break());
            (eff, minutes(b, eff).min(MAX_BREAK_MINUTES as f64))
        }
        None => (at, 0.0),
    };
    let total_break = round4(prev_break + current);
    let duty = (minutes(clock_in, effective_at) - total_break).floor().max(0.0) as i64;
    (total_break, duty)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn t(min: i64) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap() + TimeDelta::minutes(min)
    }

    #[test]
    fn break_counts_at_most_15_minutes() {
        // In at 0, break from 60, closed at 100: break 15, duty stays 60 (break time past 15m never becomes paid duty).
        assert_eq!(close(t(0), 0.0, Some(t(60)), t(100)), (15.0, 60));
    }

    #[test]
    fn stale_break_never_credits_duty_minutes() {
        // In at 0, break from 60, stale-closed at 360 (6h): worked 60m, break capped 15m -> 60m paid duty (not 345m).
        assert_eq!(close(t(0), 0.0, Some(t(60)), t(360)), (15.0, 60));
    }

    #[test]
    fn bangkok_date_helpers_use_utc_plus_7() {
        // 2026-11-27T18:00:00Z == 2026-11-28 01:00:00+07:00
        let dt: DateTime<Utc> = "2026-11-27T18:00:00Z".parse().unwrap();
        assert_eq!(bangkok_date_key(dt), "2026-11-28");

        let (s, e) = parse_bangkok_range("2026-11-28", "2026-11-28", 366).unwrap();
        assert_eq!(s.to_rfc3339(), "2026-11-27T17:00:00+00:00");
        assert_eq!(e.to_rfc3339(), "2026-11-28T16:59:59.999+00:00");
    }

    #[test]
    fn earlier_breaks_are_subtracted() {
        // 70 minutes on the clock, 10.5 already on break: 59.5 -> 59 full minutes.
        assert_eq!(close(t(0), 10.5, None, t(70)), (10.5, 59));
    }

    #[test]
    fn short_session_has_zero_duty() {
        assert_eq!(close(t(0), 0.0, None, t(0) + TimeDelta::seconds(40)).1, 0);
    }

    #[test]
    fn resume_adds_exact_break_time() {
        assert_eq!(round4(2.0 + minutes(t(0), t(3))), 5.0);
    }

    #[test]
    fn validate_date_range_rejects_reversed_and_oversized_spans() {
        assert!(validate_date_range("2026-11-01", "2026-11-30", 366).is_ok());
        assert!(validate_date_range("2026-11-30", "2026-11-01", 366).is_err());
        assert!(validate_date_range("0001-01-01", "9999-12-31", 366).is_err());
        assert!(validate_date_range("invalid", "2026-11-30", 366).is_err());
    }
}
