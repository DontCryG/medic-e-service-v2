use std::sync::Arc;
use axum::extract::FromRequestParts;
use axum::http::header;
use axum::http::request::Parts;
use serde::Deserialize;
use serde_json::Value;
use crate::db::eq;
use crate::error::AppError;
use crate::state::AppState;

/// A logged-in staff member. The Discord ID comes from the verified Supabase
/// login token, never from the request body, so nobody can act as someone else.
pub struct AuthUser {
    pub discord_id: String,
    pub role: String,
    pub ic_name: String,
}

/// Canonical admin roles — kept in sync with frontend `ADMIN_ROLES` and Postgres RLS.
pub const ADMIN_ROLES: &[&str] = &[
    "admin",
    "superadmin",
    "director",
    "deputy_director",
    "co-director",
    "management",
];

pub const VALID_ROLES: &[&str] = &[
    "user",
    "medic",
    "admin",
    "superadmin",
    "director",
    "deputy_director",
    "co-director",
    "management",
    "resigned",
];

pub fn normalize_role(role: &str) -> String {
    role.trim().to_ascii_lowercase()
}

pub fn is_valid_role(role: &str) -> bool {
    let r = normalize_role(role);
    VALID_ROLES.contains(&r.as_str())
}

pub fn is_admin_role(role: &str) -> bool {
    let r = normalize_role(role);
    ADMIN_ROLES.contains(&r.as_str())
}

pub fn is_active_staff_role(role: &str) -> bool {
    let r = normalize_role(role);
    r == "medic" || ADMIN_ROLES.contains(&r.as_str())
}

pub fn is_safe_http_url(url: &str) -> bool {
    let u = url.trim();
    if u.is_empty() || u.len() > 2048 || u.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let lower = u.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// Verified Discord OAuth user (may not yet have a row in `users` — used for initial registration).
pub struct VerifiedDiscord {
    pub discord_id: String,
}

async fn verify_bearer_discord_id(parts: &Parts, state: &Arc<AppState>) -> Result<String, AppError> {
    let token = parts
        .headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or(AppError::Unauthorized)?;

    // Supabase Auth checks the token signature and expiry for us.
    let res = state
        .http
        .get(format!("{}/auth/v1/user", state.supabase_url))
        .header("apikey", &state.anon_key)
        .bearer_auth(token)
        .send()
        .await?;
    if !res.status().is_success() {
        return Err(AppError::Unauthorized);
    }
    let user: Value = res.json().await?;
    discord_id_of(&user).ok_or(AppError::Unauthorized)
}

impl FromRequestParts<Arc<AppState>> for VerifiedDiscord {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &Arc<AppState>) -> Result<Self, Self::Rejection> {
        let discord_id = verify_bearer_discord_id(parts, state).await?;
        Ok(Self { discord_id })
    }
}

impl AuthUser {
    pub fn is_admin(&self) -> bool {
        is_admin_role(&self.role)
    }
}

#[derive(Deserialize)]
struct RoleRow {
    role: Option<String>,
    ic_name: Option<String>,
}

impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &Arc<AppState>) -> Result<Self, Self::Rejection> {
        let discord_id = verify_bearer_discord_id(parts, state).await?;

        let rows: Vec<RoleRow> = state
            .db
            .select("users", &[("select", "role,ic_name".into()), ("discord_id", eq(&discord_id))])
            .await?;
        let row = rows.into_iter().next();
        let role = normalize_role(row.as_ref().and_then(|r| r.role.as_deref()).unwrap_or(""));
        let ic_name = row.and_then(|r| r.ic_name).unwrap_or_else(|| discord_id.clone());
        if !is_active_staff_role(&role) {
            return Err(AppError::Forbidden);
        }
        Ok(Self { discord_id, role, ic_name })
    }
}

/// Read Discord ID strictly from immutable OAuth `identities` (never user-mutable `user_metadata`).
fn discord_id_of(user: &Value) -> Option<String> {
    let identity = user["identities"]
        .as_array()?
        .iter()
        .find(|i| i["provider"].as_str() == Some("discord"))?;

    identity["identity_data"]["provider_id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            identity["id"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn discord_id_ignores_forged_user_metadata() {
        let user = json!({
            "user_metadata": { "provider_id": "999999999999999999" },
            "identities": [
                { "provider": "discord", "id": "111111111111111111" }
            ]
        });
        assert_eq!(discord_id_of(&user).as_deref(), Some("111111111111111111"));
    }

    #[test]
    fn discord_id_returns_none_when_only_user_metadata_present() {
        let user = json!({
            "user_metadata": { "provider_id": "999999999999999999" },
            "identities": []
        });
        assert_eq!(discord_id_of(&user), None);
    }

    #[test]
    fn discord_id_reads_identity_data_provider_id_when_id_missing() {
        let user = json!({
            "identities": [
                { "provider": "discord", "identity_data": { "provider_id": "222222222222222222" } }
            ]
        });
        assert_eq!(discord_id_of(&user).as_deref(), Some("222222222222222222"));
    }

    #[test]
    fn role_allowlist_and_admin_checks_are_normalized() {
        assert!(is_admin_role("admin"));
        assert!(is_admin_role("SuperAdmin"));
        assert!(is_admin_role("director"));
        assert!(is_admin_role("deputy_director"));
        assert!(is_admin_role("co-director"));
        assert!(is_admin_role("management"));
        assert!(!is_admin_role("medic"));
        assert!(!is_admin_role("user"));

        assert!(is_active_staff_role("medic"));
        assert!(is_active_staff_role("  Director "));
        assert!(!is_active_staff_role(""));
        assert!(!is_active_staff_role("user"));
        assert!(!is_active_staff_role("Resigned"));
        assert!(!is_active_staff_role("banned"));
    }
}
