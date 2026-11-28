use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use axum::extract::FromRequestParts;
use axum::http::header;
use axum::http::request::Parts;
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::RwLock;
use crate::db::eq;
use crate::error::AppError;
use crate::state::AppState;

/// A logged-in staff member. The Discord ID comes from the verified Supabase
/// login token, never from the request body, so nobody can act as someone else.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthUser {
    pub discord_id: String,
    pub role: String,
    pub ic_name: String,
}

const AUTH_CACHE_TTL: Duration = Duration::from_secs(30);
const AUTH_CACHE_MAX_ENTRIES: usize = 500;

#[derive(Clone)]
struct CachedAuth {
    user: AuthUser,
    cached_at: Instant,
}

/// Short-lived in-memory cache of verified active-staff bearer tokens to avoid
/// hitting Supabase Auth + `users` on every burst API call. Explicitly invalidated
/// whenever an admin updates/deletes a user, approves a resignation, or a user
/// updates their profile.
pub struct AuthCache {
    ttl: Duration,
    max_entries: usize,
    entries: RwLock<HashMap<String, CachedAuth>>,
}

impl Default for AuthCache {
    fn default() -> Self {
        Self::new(AUTH_CACHE_TTL, AUTH_CACHE_MAX_ENTRIES)
    }
}

impl AuthCache {
    pub fn new(ttl: Duration, max_entries: usize) -> Self {
        Self {
            ttl,
            max_entries,
            entries: RwLock::new(HashMap::new()),
        }
    }

    pub async fn get(&self, token: &str, now: Instant) -> Option<AuthUser> {
        let guard = self.entries.read().await;
        let entry = guard.get(token)?;
        if now.saturating_duration_since(entry.cached_at) < self.ttl {
            Some(entry.user.clone())
        } else {
            None
        }
    }

    pub async fn insert(&self, token: String, user: AuthUser, now: Instant) {
        let mut guard = self.entries.write().await;
        if guard.len() >= self.max_entries {
            guard.retain(|_, v| now.saturating_duration_since(v.cached_at) < self.ttl);
        }
        if guard.len() >= self.max_entries {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, v)| v.cached_at)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(token, CachedAuth { user, cached_at: now });
    }

    pub async fn invalidate_discord_id(&self, discord_id: &str) {
        let mut guard = self.entries.write().await;
        guard.retain(|_, v| v.user.discord_id != discord_id);
    }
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

fn extract_bearer_token(parts: &Parts) -> Result<&str, AppError> {
    parts
        .headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|t| !t.is_empty())
        .ok_or(AppError::Unauthorized)
}

async fn verify_token_discord_id(token: &str, state: &Arc<AppState>) -> Result<String, AppError> {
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
        let token = extract_bearer_token(parts)?;
        let discord_id = verify_token_discord_id(token, state).await?;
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
        let token = extract_bearer_token(parts)?;
        let now = Instant::now();
        if let Some(cached) = state.auth_cache.get(token, now).await {
            return Ok(cached);
        }

        let discord_id = verify_token_discord_id(token, state).await?;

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

        let auth_user = Self { discord_id, role, ic_name };
        state
            .auth_cache
            .insert(token.to_string(), auth_user.clone(), Instant::now())
            .await;
        Ok(auth_user)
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

    #[tokio::test]
    async fn auth_cache_respects_ttl_invalidation_and_capacity() {
        let cache = AuthCache::new(Duration::from_secs(30), 2);
        let t0 = Instant::now();
        let u1 = AuthUser {
            discord_id: "111".into(),
            role: "medic".into(),
            ic_name: "Dr. One".into(),
        };
        let u2 = AuthUser {
            discord_id: "222".into(),
            role: "admin".into(),
            ic_name: "Dr. Two".into(),
        };
        let u3 = AuthUser {
            discord_id: "333".into(),
            role: "medic".into(),
            ic_name: "Dr. Three".into(),
        };

        cache.insert("tok1".into(), u1.clone(), t0).await;
        cache.insert("tok1b".into(), u1.clone(), t0 + Duration::from_secs(1)).await;

        assert_eq!(cache.get("tok1", t0 + Duration::from_secs(10)).await, Some(u1.clone()));
        // Expired at t0 + 30s
        assert_eq!(cache.get("tok1", t0 + Duration::from_secs(30)).await, None);

        // Invalidate removes all sessions for discord_id "111"
        cache.invalidate_discord_id("111").await;
        assert_eq!(cache.get("tok1", t0 + Duration::from_secs(5)).await, None);
        assert_eq!(cache.get("tok1b", t0 + Duration::from_secs(5)).await, None);

        // Capacity bound evicts oldest when full
        cache.insert("tok2".into(), u2.clone(), t0).await;
        cache.insert("tok3".into(), u3.clone(), t0 + Duration::from_secs(2)).await;
        cache.insert("tok4".into(), u1.clone(), t0 + Duration::from_secs(4)).await;
        assert_eq!(cache.get("tok2", t0 + Duration::from_secs(5)).await, None);
        assert_eq!(cache.get("tok3", t0 + Duration::from_secs(5)).await, Some(u3));
        assert_eq!(cache.get("tok4", t0 + Duration::from_secs(5)).await, Some(u1));
    }
}
