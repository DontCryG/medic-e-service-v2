use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{is_safe_http_url, normalize_role, AuthUser, VerifiedDiscord};
use crate::db::eq;
use crate::duty_logic::ts;
use crate::error::{ok, ok_with, ApiResult, AppError};
use crate::services::audit;
use crate::services::discord::notify_personnel_event;
use crate::services::personnel_history::{
    notify_admins, record_history, PersonnelHistoryEntry,
};
use crate::state::AppState;

const PROTECTED_SETTING_KEYS: &[&str] = &[
    "maintenance_mode",
    "queue_volunteers",
    "force_reload_signal",
    "db_cleanup_config",
    "db_cleanup_last_run",
    "db_cleanup_last_report",
    "db_cleanup_last_midnight_reset",
];

fn is_protected_setting_key(key: &str) -> bool {
    let k = key.trim();
    PROTECTED_SETTING_KEYS.contains(&k) || k.starts_with("db_cleanup_")
}

fn is_valid_setting_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

fn validate_optional_avatar(url: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(trimmed) = url.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if !is_safe_http_url(trimmed) {
        return Err(AppError::BadRequest("URL รูปภาพต้องขึ้นต้นด้วย http:// หรือ https://".into()));
    }
    Ok(Some(trimmed.to_string()))
}

// ---------------------------------------------------------------------------
// Profile (Self)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct RegisterProfileReq {
    pub ic_name: String,
    pub ic_phone: String,
    pub avatar_url: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateProfileReq {
    pub ic_name: String,
    pub ic_phone: String,
    pub avatar_url: Option<String>,
}

#[derive(Deserialize)]
pub struct SyncAvatarReq {
    pub avatar_url: String,
}

#[derive(Deserialize)]
pub struct RequestRehireReq {
    pub ic_name: String,
    pub ic_phone: String,
    pub avatar_url: Option<String>,
    pub reason: String,
}

#[derive(Deserialize)]
struct DiscordIdRow {
    #[allow(dead_code)]
    discord_id: String,
}

#[derive(Deserialize)]
struct RehireTargetRow {
    role: Option<String>,
}

pub async fn register_profile(
    State(st): State<Arc<AppState>>,
    discord: VerifiedDiscord,
    Json(req): Json<RegisterProfileReq>,
) -> ApiResult<()> {
    let ic_name = req.ic_name.trim();
    let ic_phone = req.ic_phone.trim();
    if ic_name.chars().count() < 2 || ic_name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อ-นามสกุล IC (2-100 ตัวอักษร)".into()));
    }
    if ic_phone.chars().count() < 4 || ic_phone.chars().count() > 30 {
        return Err(AppError::BadRequest("กรุณาระบุเบอร์โทรศัพท์ IC ที่ถูกต้อง".into()));
    }
    let avatar_url = validate_optional_avatar(req.avatar_url.as_deref())?;

    let existing: Vec<DiscordIdRow> = st
        .db
        .select(
            "users",
            &[("select", "discord_id".into()), ("discord_id", eq(&discord.discord_id)), ("limit", "1".into())],
        )
        .await?;
    if !existing.is_empty() {
        return Err(AppError::Conflict("บัญชี Discord นี้ลงทะเบียนไว้แล้ว".into()));
    }

    st.db
        .insert(
            "users",
            &json!({
                "discord_id": discord.discord_id,
                "ic_name": ic_name,
                "ic_phone": ic_phone,
                "avatar_url": avatar_url,
                "role": "user"
            }),
        )
        .await?;

    record_history(
        &st.db,
        PersonnelHistoryEntry {
            discord_id: &discord.discord_id,
            event_type: "registered",
            previous_role: None,
            new_role: Some("user"),
            previous_position_id: None,
            previous_position_name: None,
            new_position_id: None,
            new_position_name: None,
            reason: Some("ลงทะเบียนเข้าสู่ระบบใหม่"),
            actor_discord_id: Some(&discord.discord_id),
            actor_name: Some(ic_name),
            source_leave_id: None,
        },
    )
    .await?;

    notify_admins(
        &st.db,
        Some(&discord.discord_id),
        "มีผู้สมัครบุคลากรใหม่รออนุมัติ",
        &format!("{ic_name} ลงทะเบียนเข้ามาใหม่และรอการอนุมัติสิทธิ์"),
        "new_registration",
        "/personnel?tab=user",
    )
    .await;

    notify_personnel_event(
        Arc::clone(&st),
        "🆕 มีผู้สมัครบุคลากรใหม่รออนุมัติ".into(),
        format!("**ชื่อ IC:** {ic_name} (<@{}>)\n**เบอร์โทร:** {ic_phone}\n**สถานะ:** รอแอดมินอนุมัติสิทธิ์", discord.discord_id),
        15844367,
    );

    audit::log_action(
        &st.db,
        &discord.discord_id,
        Some(ic_name),
        "USER_REGISTER",
        "user",
        Some(&discord.discord_id),
        None,
    )
    .await;

    Ok(ok("ลงทะเบียนบุคลากรใหม่สำเร็จ"))
}

pub async fn request_rehire(
    State(st): State<Arc<AppState>>,
    discord: VerifiedDiscord,
    Json(req): Json<RequestRehireReq>,
) -> ApiResult<()> {
    let ic_name = req.ic_name.trim();
    let ic_phone = req.ic_phone.trim();
    let reason = req.reason.trim();
    if ic_name.chars().count() < 2 || ic_name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อ-นามสกุล IC (2-100 ตัวอักษร)".into()));
    }
    if ic_phone.chars().count() < 4 || ic_phone.chars().count() > 30 {
        return Err(AppError::BadRequest("กรุณาระบุเบอร์โทรศัพท์ IC ที่ถูกต้อง".into()));
    }
    if reason.chars().count() < 2 || reason.chars().count() > 1000 {
        return Err(AppError::BadRequest("กรุณาระบุเหตุผลการขอกลับเข้าทำงาน (2-1,000 ตัวอักษร)".into()));
    }
    let avatar_url = validate_optional_avatar(req.avatar_url.as_deref())?;

    let rows: Vec<RehireTargetRow> = st
        .db
        .select(
            "users",
            &[
                ("select", "role".into()),
                ("discord_id", eq(&discord.discord_id)),
                ("limit", "1".into()),
            ],
        )
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบบัญชีผู้ใช้ในระบบ กรุณาลงทะเบียนใหม่".into()));
    };
    let current_role = normalize_role(existing.role.as_deref().unwrap_or(""));
    if current_role != "resigned" {
        return Err(AppError::Conflict("เฉพาะบุคลากรที่พ้นสภาพแล้วเท่านั้นจึงจะส่งคำขอขอกลับเข้าทำงานได้".into()));
    }

    let now_str = ts(Utc::now());
    let mut update_payload = json!({
        "ic_name": ic_name,
        "ic_phone": ic_phone,
        "rehire_requested_at": now_str,
        "rehire_reason": reason,
    });
    if let Some(url) = avatar_url {
        update_payload["avatar_url"] = json!(url);
    }

    st.db
        .update("users", &[("discord_id", eq(&discord.discord_id))], &update_payload)
        .await?;

    record_history(
        &st.db,
        PersonnelHistoryEntry {
            discord_id: &discord.discord_id,
            event_type: "rehire_requested",
            previous_role: Some("resigned"),
            new_role: Some("resigned"),
            previous_position_id: None,
            previous_position_name: None,
            new_position_id: None,
            new_position_name: None,
            reason: Some(reason),
            actor_discord_id: Some(&discord.discord_id),
            actor_name: Some(ic_name),
            source_leave_id: None,
        },
    )
    .await?;

    notify_admins(
        &st.db,
        Some(&discord.discord_id),
        "คำขอขอกลับเข้าทำงานใหม่",
        &format!("{ic_name} ส่งคำขอขอกลับเข้าทำงาน: {reason}"),
        "rehire_request",
        "/personnel?tab=rehire_pending",
    )
    .await;

    notify_personnel_event(
        Arc::clone(&st),
        "🔄 มีคำขอขอกลับเข้าทำงานใหม่".into(),
        format!("**ผู้ยื่นคำขอ:** {ic_name} (<@{}>)\n**เหตุผล:** {reason}\n**สถานะ:** รอแอดมินพิจารณา", discord.discord_id),
        1752220,
    );

    audit::log_action(
        &st.db,
        &discord.discord_id,
        Some(ic_name),
        "REHIRE_REQUEST",
        "user",
        Some(&discord.discord_id),
        Some(&json!({ "reason": reason })),
    )
    .await;

    Ok(ok("ส่งคำขอขอกลับเข้าทำงานเรียบร้อยแล้ว โปรดรอผู้อำนวยการพิจารณา"))
}

pub async fn update_profile(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<UpdateProfileReq>,
) -> ApiResult<()> {
    let ic_name = req.ic_name.trim();
    let ic_phone = req.ic_phone.trim();
    if ic_name.chars().count() < 2 || ic_name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อ-นามสกุล IC (2-100 ตัวอักษร)".into()));
    }
    if ic_phone.chars().count() < 4 || ic_phone.chars().count() > 30 {
        return Err(AppError::BadRequest("กรุณาระบุเบอร์โทรศัพท์ IC ที่ถูกต้อง".into()));
    }
    let avatar_url = validate_optional_avatar(req.avatar_url.as_deref())?;

    st.db
        .update(
            "users",
            &[("discord_id", eq(&user.discord_id))],
            &json!({
                "ic_name": ic_name,
                "ic_phone": ic_phone,
                "avatar_url": avatar_url
            }),
        )
        .await?;
    st.auth_cache.invalidate_discord_id(&user.discord_id).await;

    Ok(ok("อัปเดตข้อมูลโปรไฟล์สำเร็จ"))
}

pub async fn sync_avatar(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<SyncAvatarReq>,
) -> ApiResult<()> {
    let Some(avatar_url) = validate_optional_avatar(Some(&req.avatar_url))? else {
        return Err(AppError::BadRequest("กรุณาระบุลิงก์รูปภาพ".into()));
    };

    st.db
        .update(
            "users",
            &[("discord_id", eq(&user.discord_id))],
            &json!({ "avatar_url": avatar_url }),
        )
        .await?;

    Ok(ok("ซิงค์รูปโปรไฟล์สำเร็จ"))
}

// ---------------------------------------------------------------------------
// Notifications (Self-scoped)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct NotificationIdReq {
    pub id: String,
}

fn notification_scope_filter(user: &AuthUser) -> (&'static str, String) {
    if user.is_admin() {
        ("discord_id", format!("in.({},ALL_ADMINS)", user.discord_id))
    } else {
        ("discord_id", eq(&user.discord_id))
    }
}

pub async fn mark_notification_read(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<NotificationIdReq>,
) -> ApiResult<()> {
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสการแจ้งเตือน".into()));
    }
    st.db
        .update(
            "notifications",
            &[("id", eq(id)), notification_scope_filter(&user)],
            &json!({ "is_read": true }),
        )
        .await?;
    Ok(ok("อ่านการแจ้งเตือนแล้ว"))
}

pub async fn mark_all_notifications_read(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
) -> ApiResult<()> {
    st.db
        .update(
            "notifications",
            &[notification_scope_filter(&user), ("is_read", eq("false"))],
            &json!({ "is_read": true }),
        )
        .await?;
    Ok(ok("อ่านการแจ้งเตือนทั้งหมดแล้ว"))
}

pub async fn delete_notification(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<NotificationIdReq>,
) -> ApiResult<()> {
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสการแจ้งเตือน".into()));
    }
    st.db
        .delete("notifications", &[("id", eq(id)), notification_scope_filter(&user)])
        .await?;
    Ok(ok("ลบการแจ้งเตือนแล้ว"))
}

pub async fn delete_all_notifications(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
) -> ApiResult<()> {
    st.db
        .delete_minimal("notifications", &[notification_scope_filter(&user)])
        .await?;
    Ok(ok("ลบการแจ้งเตือนทั้งหมดแล้ว"))
}

// ---------------------------------------------------------------------------
// Admin: Positions
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct PositionUpsertReq {
    pub id: Option<String>,
    pub name: String,
    pub rank: i64,
    pub oc_rate: f64,
    pub ic_rate: f64,
}

#[derive(Deserialize)]
pub struct IdReq {
    pub id: String,
}

fn validate_position_fields(req: &PositionUpsertReq) -> Result<String, AppError> {
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อตำแหน่ง (1-100 ตัวอักษร)".into()));
    }
    if req.rank < 0 || req.rank > 1000 {
        return Err(AppError::BadRequest("ลำดับยศต้องอยู่ระหว่าง 0 ถึง 1,000".into()));
    }
    if !req.oc_rate.is_finite() || req.oc_rate < 0.0 || !req.ic_rate.is_finite() || req.ic_rate < 0.0 {
        return Err(AppError::BadRequest("อัตราค่าตอบแทนต้องไม่ติดลบ".into()));
    }
    Ok(name.to_string())
}

pub async fn add_position(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<PositionUpsertReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let name = validate_position_fields(&req)?;
    let row = st
        .db
        .insert_returning(
            "positions",
            &json!({
                "name": name,
                "rank": req.rank,
                "oc_rate": req.oc_rate,
                "ic_rate": req.ic_rate
            }),
        )
        .await?;

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "POSITION_ADD",
        "position",
        None,
        Some(&json!({ "name": name, "rank": req.rank })),
    )
    .await;

    Ok(ok_with("เพิ่มตำแหน่งสำเร็จ", row))
}

pub async fn update_position(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<PositionUpsertReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let id = req.id.as_deref().map(str::trim).unwrap_or("");
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสตำแหน่ง".into()));
    }
    let name = validate_position_fields(&req)?;

    let rows = st
        .db
        .update_returning(
            "positions",
            &[("id", eq(id))],
            &json!({
                "name": name,
                "rank": req.rank,
                "oc_rate": req.oc_rate,
                "ic_rate": req.ic_rate
            }),
        )
        .await?;
    if rows.as_array().is_none_or(|a| a.is_empty()) {
        return Err(AppError::NotFound("ไม่พบตำแหน่งที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "POSITION_UPDATE",
        "position",
        Some(id),
        Some(&json!({ "name": name, "rank": req.rank })),
    )
    .await;

    Ok(ok_with("แก้ไขตำแหน่งสำเร็จ", rows))
}

pub async fn delete_position(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<IdReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสตำแหน่ง".into()));
    }

    let in_use: Vec<DiscordIdRow> = st
        .db
        .select(
            "users",
            &[("select", "discord_id".into()), ("position_id", eq(id)), ("limit", "1".into())],
        )
        .await?;
    if !in_use.is_empty() {
        return Err(AppError::Conflict(
            "ไม่สามารถลบตำแหน่งนี้ได้ เนื่องจากมีบุคลากรที่กำลังใช้ตำแหน่งนี้อยู่ กรุณาเปลี่ยนตำแหน่งของบุคลากรก่อน".into(),
        ));
    }

    let deleted = st.db.delete("positions", &[("id", eq(id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบตำแหน่งที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "POSITION_DELETE",
        "position",
        Some(id),
        None,
    )
    .await;

    Ok(ok("ลบตำแหน่งสำเร็จ"))
}

// ---------------------------------------------------------------------------
// Admin: System Settings & Maintenance Mode
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct SaveSettingReq {
    pub key: String,
    pub value: String,
    pub description: Option<String>,
    #[serde(rename = "type")]
    pub setting_type: Option<String>,
}

#[derive(Deserialize)]
pub struct DeleteSettingReq {
    pub key: String,
}

#[derive(Deserialize)]
pub struct SaveMaintenanceReq {
    pub enabled: bool,
    pub title: String,
    pub message: String,
    pub estimated_end: Option<String>,
}

pub async fn save_setting(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<SaveSettingReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let key = req.key.trim();
    if !is_valid_setting_key(key) {
        return Err(AppError::BadRequest("Key ต้องประกอบด้วยตัวอักษรพิมพ์เล็ก ตัวเลข หรือ _ (ไม่เกิน 64 ตัว)".into()));
    }
    if is_protected_setting_key(key) {
        return Err(AppError::Forbidden);
    }
    if req.value.len() > 10_000 {
        return Err(AppError::BadRequest("ค่าการตั้งค่ามีขนาดใหญ่เกินกำหนด".into()));
    }

    let setting_type = req
        .setting_type
        .as_deref()
        .map(str::trim)
        .filter(|s| matches!(*s, "text" | "number" | "boolean" | "json"))
        .unwrap_or("text");

    let row = st
        .db
        .upsert_returning(
            "system_settings",
            "key",
            &json!({
                "key": key,
                "value": req.value,
                "description": req.description.unwrap_or_default(),
                "type": setting_type,
                "updated_at": ts(Utc::now())
            }),
        )
        .await?;

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "SETTING_SAVE",
        "system_setting",
        Some(key),
        Some(&json!({ "type": setting_type })),
    )
    .await;

    if key == crate::services::manager::SETTING_KEY_MIN_DOCTORS_FOR_MANAGER {
        let _ = crate::services::manager::release_managers_if_below_minimum(&st.db).await;
    }

    Ok(ok_with("บันทึกการตั้งค่าสำเร็จ", row))
}

pub async fn delete_setting(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<DeleteSettingReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let key = req.key.trim();
    if key.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Key".into()));
    }
    if is_protected_setting_key(key) {
        return Err(AppError::Forbidden);
    }

    let deleted = st.db.delete("system_settings", &[("key", eq(key))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบการตั้งค่าที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "SETTING_DELETE",
        "system_setting",
        Some(key),
        None,
    )
    .await;

    Ok(ok("ลบการตั้งค่าสำเร็จ"))
}

pub async fn save_maintenance(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<SaveMaintenanceReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let now = ts(Utc::now());
    let config = json!({
        "enabled": req.enabled,
        "title": req.title.trim(),
        "message": req.message.trim(),
        "estimated_end": req.estimated_end.unwrap_or_default().trim().to_string(),
        "updated_by": user.ic_name,
        "updated_at": now
    });

    st.db
        .upsert(
            "system_settings",
            "key",
            &json!({
                "key": "maintenance_mode",
                "value": config.to_string(),
                "description": "โหมดปิดปรับปรุงและพัฒนาระบบ (Maintenance Mode)",
                "type": "json",
                "updated_at": now
            }),
        )
        .await?;

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "MAINTENANCE_UPDATE",
        "system_setting",
        Some("maintenance_mode"),
        Some(&json!({ "enabled": req.enabled })),
    )
    .await;

    Ok(ok_with("บันทึกการตั้งค่าโหมดปิดปรับปรุงสำเร็จ", config))
}

// ---------------------------------------------------------------------------
// Admin: Force Reload All Connected Clients (DB-backed Realtime signal)
// ---------------------------------------------------------------------------

pub const FORCE_RELOAD_COOLDOWN_MS: i64 = 15_000;

#[derive(Deserialize)]
pub struct ForceReloadReq {
    pub reason: Option<String>,
}

#[derive(Deserialize)]
struct SettingValueRow {
    value: Option<String>,
}

pub fn check_force_reload_cooldown(last_triggered_ms: Option<i64>, now_ms: i64) -> Result<(), AppError> {
    if let Some(last) = last_triggered_ms {
        let elapsed = now_ms - last;
        if (0..FORCE_RELOAD_COOLDOWN_MS).contains(&elapsed) {
            let remaining = (FORCE_RELOAD_COOLDOWN_MS - elapsed + 999) / 1000;
            return Err(AppError::Conflict(format!(
                "เพิ่งส่งคำสั่งรีเฟรชไปแล้ว กรุณารออีก {remaining} วินาที"
            )));
        }
    }
    Ok(())
}

pub async fn trigger_force_reload(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    payload: Option<Json<ForceReloadReq>>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let reason = payload
        .and_then(|Json(req)| req.reason)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if reason.as_deref().is_some_and(|s| s.chars().count() > 200) {
        return Err(AppError::BadRequest("ข้อความเหตุผลต้องไม่เกิน 200 ตัวอักษร".into()));
    }

    let now = Utc::now();
    let now_ms = now.timestamp_millis();

    let existing: Vec<SettingValueRow> = st
        .db
        .select(
            "system_settings",
            &[("select", "value".into()), ("key", eq("force_reload_signal")), ("limit", "1".into())],
        )
        .await?;
    let last_ms = existing
        .first()
        .and_then(|r| r.value.as_deref())
        .and_then(|v| serde_json::from_str::<Value>(v).ok())
        .and_then(|j| j.get("triggered_at_ms").and_then(|x| x.as_i64()));
    check_force_reload_cooldown(last_ms, now_ms)?;

    let now_iso = ts(now);
    let signal = json!({
        "nonce": now_ms.to_string(),
        "triggered_at_ms": now_ms,
        "triggered_at": now_iso,
        "triggered_by": user.ic_name,
        "triggered_by_id": user.discord_id,
        "reason": reason
    });

    st.db
        .upsert(
            "system_settings",
            "key",
            &json!({
                "key": "force_reload_signal",
                "value": signal.to_string(),
                "description": "สัญญาณสั่งรีเฟรชหน้าเว็บทุกเครื่อง (Admin Only)",
                "type": "json",
                "updated_at": now_iso
            }),
        )
        .await?;

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "FORCE_RELOAD",
        "system_setting",
        Some("force_reload_signal"),
        Some(&json!({ "nonce": now_ms.to_string(), "reason": reason })),
    )
    .await;

    Ok(ok_with("ส่งคำสั่งรีเฟรชไปยังทุกเครื่องสำเร็จ", signal))
}

// ---------------------------------------------------------------------------
// Admin: Gangs & Families
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct GroupAddReq {
    pub kind: String,
    pub name: String,
}

#[derive(Deserialize)]
pub struct GroupUpdateReq {
    pub kind: String,
    pub id: String,
    pub name: String,
}

#[derive(Deserialize)]
pub struct GroupDeleteReq {
    pub kind: String,
    pub id: String,
}

fn group_table(kind: &str) -> Result<&'static str, AppError> {
    match kind.trim() {
        "gang" => Ok("gangs"),
        "family" => Ok("families"),
        _ => Err(AppError::BadRequest("ประเภทกลุ่มไม่ถูกต้อง".into())),
    }
}

pub async fn add_group(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<GroupAddReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let table = group_table(&req.kind)?;
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุชื่อ (1-100 ตัวอักษร)".into()));
    }

    let row = st.db.insert_returning(table, &json!({ "name": name })).await?;
    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "GROUP_ADD",
        table,
        None,
        Some(&json!({ "name": name })),
    )
    .await;
    Ok(ok_with("เพิ่มข้อมูลสำเร็จ", row))
}

pub async fn update_group(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<GroupUpdateReq>,
) -> ApiResult<Value> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let table = group_table(&req.kind)?;
    let id = req.id.trim();
    let name = req.name.trim();
    if id.is_empty() || name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::BadRequest("กรุณาระบุข้อมูลให้ครบถ้วน".into()));
    }

    let rows = st
        .db
        .update_returning(table, &[("id", eq(id))], &json!({ "name": name }))
        .await?;
    if rows.as_array().is_none_or(|a| a.is_empty()) {
        return Err(AppError::NotFound("ไม่พบข้อมูลที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "GROUP_UPDATE",
        table,
        Some(id),
        Some(&json!({ "name": name })),
    )
    .await;
    Ok(ok_with("แก้ไขข้อมูลสำเร็จ", rows))
}

pub async fn delete_group(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(req): Json<GroupDeleteReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    let table = group_table(&req.kind)?;
    let id = req.id.trim();
    if id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุรหัสข้อมูล".into()));
    }

    let deleted = st.db.delete(table, &[("id", eq(id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบข้อมูลที่ระบุ".into()));
    }

    audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "GROUP_DELETE",
        table,
        Some(id),
        None,
    )
    .await;
    Ok(ok("ลบข้อมูลสำเร็จ"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_and_valid_setting_keys() {
        assert!(is_protected_setting_key("maintenance_mode"));
        assert!(is_protected_setting_key("queue_volunteers"));
        assert!(is_protected_setting_key("force_reload_signal"));
        assert!(is_protected_setting_key("db_cleanup_config"));
        assert!(is_protected_setting_key("db_cleanup_custom"));
        assert!(!is_protected_setting_key("org_name"));

        assert!(is_valid_setting_key("org_name"));
        assert!(is_valid_setting_key("salary_rate_2"));
        assert!(!is_valid_setting_key("Org Name"));
        assert!(!is_valid_setting_key(""));
    }

    #[test]
    fn force_reload_cooldown_blocks_rapid_retriggers() {
        assert!(check_force_reload_cooldown(None, 1_000_000).is_ok());
        assert!(matches!(
            check_force_reload_cooldown(Some(1_000_000), 1_005_000),
            Err(AppError::Conflict(_))
        ));
        assert!(check_force_reload_cooldown(Some(1_000_000), 1_015_000).is_ok());
    }
}
