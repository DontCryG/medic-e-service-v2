use std::sync::Arc;
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use tracing::warn;

use crate::db::eq;
use crate::state::AppState;

const BOT_USERNAME: &str = "Medic Hospital System";
const BOT_AVATAR_URL: &str = "https://cdn-icons-png.flaticon.com/512/3063/3063176.png";

#[derive(Deserialize)]
struct UserRow {
    ic_name: Option<String>,
}

async fn get_doctor_label(st: &AppState, discord_id: &str) -> String {
    let rows: Vec<UserRow> = st
        .db
        .select("users", &[("select", "ic_name".into()), ("discord_id", eq(discord_id))])
        .await
        .unwrap_or_default();

    match rows.first().and_then(|r| r.ic_name.as_deref()) {
        Some(name) if !name.is_empty() => format!("{name} (<@{discord_id}>)"),
        _ => format!("<@{discord_id}>"),
    }
}

fn active_webhook(st: &AppState) -> Option<String> {
    st.discord_webhook_url
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
}

async fn post_embed(
    st: &AppState,
    webhook: &str,
    title: &str,
    description: String,
    color: u32,
    context: &str,
) {
    let payload = json!({
        "username": BOT_USERNAME,
        "avatar_url": BOT_AVATAR_URL,
        "embeds": [{
            "title": title,
            "description": description,
            "color": color,
            "timestamp": Utc::now().to_rfc3339()
        }]
    });

    match st.http.post(webhook).json(&payload).send().await {
        Ok(res) if !res.status().is_success() => {
            warn!("Discord {context} webhook returned HTTP {}", res.status());
        }
        Err(e) => {
            warn!("Failed to send Discord {context} notification: {e:?}");
        }
        Ok(_) => {}
    }
}

pub fn notify_clock_in(st: Arc<AppState>, discord_id: String) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        let label = get_doctor_label(&st, &discord_id).await;
        post_embed(
            &st,
            &webhook,
            "🩺 แพทย์เข้าเวร (Clock In)",
            format!("**แพทย์:** {label}\n**สถานะ:** เข้าเวรเรียบร้อยแล้ว"),
            3066993,
            "clock-in",
        )
        .await;
    });
}

pub fn notify_break(st: Arc<AppState>, discord_id: String, on_break: bool) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        let label = get_doctor_label(&st, &discord_id).await;
        let (title, desc, color) = if on_break {
            (
                "☕ เริ่มพักเบรก (Break Started)",
                format!("**แพทย์:** {label}\n**สถานะ:** เริ่มพักเบรก (จำกัดเวลาสูงสุด 15 นาที)"),
                16766720,
            )
        } else {
            (
                "🩺 กลับเข้าเวร (Break Resumed)",
                format!("**แพทย์:** {label}\n**สถานะ:** สิ้นสุดการพักเบรก กลับเข้าปฏิบัติงาน"),
                3066993,
            )
        };
        post_embed(&st, &webhook, title, desc, color, "break").await;
    });
}

pub fn notify_clock_out(st: Arc<AppState>, discord_id: String, duty_minutes: i64, deleted: bool) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        let label = get_doctor_label(&st, &discord_id).await;
        let (title, desc, color) = if deleted {
            (
                "⚠️ ยกเลิกการเข้าเวร",
                format!("**แพทย์:** {label}\n**รายละเอียด:** ยกเลิกการเข้าเวรเนื่องจากเวลาปฏิบัติงานไม่ถึง 1 นาที"),
                15105570,
            )
        } else {
            let hours = duty_minutes / 60;
            let mins = duty_minutes % 60;
            let time_str = if hours > 0 {
                format!("{hours} ชั่วโมง {mins} นาที")
            } else {
                format!("{mins} นาที")
            };
            (
                "🚪 แพทย์ออกเวร (Clock Out)",
                format!("**แพทย์:** {label}\n**เวลาปฏิบัติงานสุทธิ:** {time_str} ({duty_minutes} นาที)"),
                8266446,
            )
        };
        post_embed(&st, &webhook, title, desc, color, "clock-out").await;
    });
}

pub fn notify_auto_clock_out(st: Arc<AppState>, discord_id: String) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        let label = get_doctor_label(&st, &discord_id).await;
        post_embed(
            &st,
            &webhook,
            "🚨 ระบบตัดเวรอัตโนมัติ (Auto Clock Out)",
            format!(
                "**แพทย์:** {label}\n**สาเหตุ:** พักเบรกเกินกำหนด 15 นาที\nระบบได้ทำการออกเวรและเคลียร์สถานะคิวให้อัตโนมัติแล้ว"
            ),
            15158332,
            "auto-clock-out",
        )
        .await;
    });
}

pub fn notify_leave_event(st: Arc<AppState>, title: String, description: String, color: u32) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        post_embed(&st, &webhook, &title, description, color, "leave").await;
    });
}

pub fn notify_personnel_event(st: Arc<AppState>, title: String, description: String, color: u32) {
    let Some(webhook) = active_webhook(&st) else {
        return;
    };
    tokio::spawn(async move {
        post_embed(&st, &webhook, &title, description, color, "personnel").await;
    });
}
