use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use tracing::info;

use crate::auth::{is_valid_role, normalize_role, AuthUser};
use crate::db::eq;
use crate::error::{ok, ApiResult, AppError};
use crate::state::AppState;

#[derive(Deserialize)]
pub struct DeleteUserReq {
    pub target_discord_id: String,
}

#[derive(Deserialize)]
pub struct UpdateUserReq {
    pub target_discord_id: String,
    pub role: String,
    pub position_id: Option<String>,
}

#[derive(Deserialize)]
struct TargetUserRow {
    role: Option<String>,
}

pub fn can_delete_user(
    caller_id: &str,
    caller_role: &str,
    target_id: &str,
    target_role: &str,
) -> Result<(), AppError> {
    if caller_id == target_id {
        return Err(AppError::BadRequest("ไม่สามารถลบบัญชีของตัวเองได้".into()));
    }
    if normalize_role(target_role) == "superadmin" && normalize_role(caller_role) != "superadmin" {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

pub fn can_assign_role(
    caller_role: &str,
    target_existing_role: &str,
    new_role: &str,
) -> Result<(), AppError> {
    if !is_valid_role(new_role) {
        return Err(AppError::BadRequest("บทบาทที่ระบุไม่ถูกต้อง".into()));
    }
    let caller_is_super = normalize_role(caller_role) == "superadmin";
    if !caller_is_super
        && (normalize_role(target_existing_role) == "superadmin" || normalize_role(new_role) == "superadmin")
    {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

pub async fn update_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<UpdateUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุ Discord ID ของบุคลากร".into()));
    }
    let new_role = normalize_role(&payload.role);

    let rows: Vec<TargetUserRow> = st
        .db
        .select("users", &[("select", "role".into()), ("discord_id", eq(target_id))])
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let existing_role = existing.role.as_deref().unwrap_or("");
    can_assign_role(&user.role, existing_role, &new_role)?;

    let position_id = payload
        .position_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    st.db
        .update(
            "users",
            &[("discord_id", eq(target_id))],
            &json!({
                "role": new_role,
                "position_id": position_id
            }),
        )
        .await?;
    st.auth_cache.invalidate_discord_id(target_id).await;

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_UPDATE",
        "user",
        Some(target_id),
        Some(&json!({ "role": new_role, "position_id": position_id })),
    )
    .await;

    info!("👤 [Admin] Personnel {target_id} updated by admin {}", user.discord_id);
    Ok(ok("บันทึกข้อมูลบุคลากรสำเร็จ"))
}

pub async fn delete_user(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<DeleteUserReq>,
) -> ApiResult<()> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }

    let target_id = payload.target_discord_id.trim();
    if target_id.is_empty() {
        return Err(AppError::BadRequest("Target Discord ID is required".into()));
    }

    let rows: Vec<TargetUserRow> = st
        .db
        .select("users", &[("select", "role".into()), ("discord_id", eq(target_id))])
        .await?;
    let Some(existing) = rows.first() else {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    };
    let target_role = existing.role.as_deref().unwrap_or("");
    can_delete_user(&user.discord_id, &user.role, target_id, target_role)?;

    // 1. Delete optional legacy child tables first (ignore missing tables on fresh schemas)
    st.db.delete_minimal_if_exists("accounting_logs", &[("discord_id", eq(target_id))]).await?;
    st.db.delete_minimal_if_exists("inventory_logs", &[("discord_id", eq(target_id))]).await?;
    // 2. Delete core child references across active system tables
    st.db.delete_minimal("queue_status", &[("discord_id", eq(target_id))]).await?;
    st.db.delete_minimal("duty_logs", &[("discord_id", eq(target_id))]).await?;
    st.db.delete_minimal("queue_manager_logs", &[("discord_id", eq(target_id))]).await?;
    st.db.delete_minimal("leave_requests", &[("discord_id", eq(target_id))]).await?;
    st.db.delete_minimal("notifications", &[("discord_id", eq(target_id))]).await?;
    if let Err(e) = crate::services::manager::release_managers_if_below_minimum(&st.db).await {
        tracing::warn!("failed to check minimum on-duty doctors after user deletion: {e:?}");
    }

    // 2. Delete user record from users table
    let deleted = st.db.delete("users", &[("discord_id", eq(target_id))]).await?;
    if deleted == 0 {
        return Err(AppError::NotFound("ไม่พบข้อมูลบุคลากรที่ระบุ".into()));
    }
    st.auth_cache.invalidate_discord_id(target_id).await;

    crate::services::audit::log_action(
        &st.db,
        &user.discord_id,
        Some(&user.ic_name),
        "USER_DELETE",
        "user",
        Some(target_id),
        None,
    )
    .await;

    info!("🗑️ [Admin] Personnel {target_id} deleted successfully by admin {}", user.discord_id);
    Ok(ok("ลบข้อมูลบุคลากรสำเร็จ"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_user_blocks_self_and_protects_superadmin() {
        assert!(matches!(
            can_delete_user("111", "superadmin", "111", "superadmin"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            can_delete_user("222", "admin", "111", "superadmin"),
            Err(AppError::Forbidden)
        ));
        assert!(can_delete_user("222", "admin", "333", "medic").is_ok());
        assert!(can_delete_user("111", "superadmin", "222", "superadmin").is_ok());
    }

    #[test]
    fn role_assignment_enforces_allowlist_and_superadmin_guard() {
        assert!(can_assign_role("admin", "medic", "director").is_ok());
        assert!(can_assign_role("admin", "medic", "superadmin").is_err());
        assert!(can_assign_role("admin", "superadmin", "medic").is_err());
        assert!(can_assign_role("superadmin", "medic", "superadmin").is_ok());
        assert!(can_assign_role("superadmin", "medic", "godmode").is_err());
    }
}
