mod auth;
mod config;
mod db;
mod duty_logic;
mod error;
mod handlers;
mod services;
mod state;

use std::net::SocketAddr;
use std::sync::Arc;
use axum::http::{header, HeaderValue, Method};
use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::config::Config;
use crate::handlers::{admin, analytics, app, audit, db_cleaner, discord_bot, duty, health, leave, queue, salary};
use crate::services::break_watchdog::start_break_watchdog;
use crate::services::db_cleaner::start_cleanup_worker;
use crate::services::discord_bot::register_slash_commands_if_configured;
use crate::state::AppState;

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    info!("Shutdown signal received, stopping server gracefully...");
}

#[tokio::main]
async fn main() {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "backend=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env();
    let state = Arc::new(AppState::new(&config));

    start_break_watchdog(Arc::clone(&state));
    start_cleanup_worker(Arc::clone(&state));

    let bot_state = Arc::clone(&state);
    tokio::spawn(async move {
        register_slash_commands_if_configured(&bot_state).await;
    });

    // Login uses a Bearer token (not cookies), so "*" is safe for development.
    // Set CORS_ORIGIN to the real site URL in production.
    let origin = match config.cors_origin.trim() {
        "*" => AllowOrigin::any(),
        o => {
            let hv = HeaderValue::from_str(o)
                .unwrap_or_else(|e| panic!("Invalid CORS_ORIGIN '{o}': {e}"));
            AllowOrigin::exact(hv)
        }
    };
    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    let router = Router::new()
        .route("/api/health", get(health::health_check))
        // Profile (self)
        .route("/api/profile/register", post(app::register_profile))
        .route("/api/profile/request-rehire", post(app::request_rehire))
        .route("/api/profile/update", post(app::update_profile))
        .route("/api/profile/sync-avatar", post(app::sync_avatar))
        // Notifications (self)
        .route("/api/notifications/mark-read", post(app::mark_notification_read))
        .route("/api/notifications/mark-all-read", post(app::mark_all_notifications_read))
        .route("/api/notifications/delete", post(app::delete_notification))
        .route("/api/notifications/delete-all", post(app::delete_all_notifications))
        // Duty & Admin Duty CRUD
        .route("/api/duty/clock-in", post(duty::clock_in))
        .route("/api/duty/toggle-break", post(duty::toggle_break))
        .route("/api/duty/clock-out", post(duty::clock_out))
        .route("/api/admin/duty/add", post(duty::admin_add_duty))
        .route("/api/admin/duty/update", post(duty::admin_update_duty))
        .route("/api/admin/duty/delete", post(duty::admin_delete_duty))
        // Queue & Volunteers
        .route("/api/queue/status", post(queue::update_status))
        .route("/api/queue/clear", post(queue::clear_queue))
        .route("/api/queue/remark", post(queue::update_remark))
        .route("/api/queue/volunteers/add", post(queue::add_volunteer))
        .route("/api/queue/volunteers/update", post(queue::update_volunteer))
        .route("/api/queue/volunteers/remove", post(queue::remove_volunteer))
        // Admin Personnel, Positions, Settings, Maintenance, Groups
        .route("/api/admin/user/approve", post(admin::approve_user))
        .route("/api/admin/user/reject-registration", post(admin::reject_registration))
        .route("/api/admin/user/rehire", post(admin::rehire_user))
        .route("/api/admin/user/reject-rehire", post(admin::reject_rehire))
        .route("/api/admin/user/update", post(admin::update_user))
        .route("/api/admin/user/delete", post(admin::delete_user))
        .route("/api/admin/positions/add", post(app::add_position))
        .route("/api/admin/positions/update", post(app::update_position))
        .route("/api/admin/positions/delete", post(app::delete_position))
        .route("/api/admin/settings/save", post(app::save_setting))
        .route("/api/admin/settings/delete", post(app::delete_setting))
        .route("/api/admin/maintenance/save", post(app::save_maintenance))
        .route("/api/admin/force-reload", post(app::trigger_force_reload))
        .route("/api/admin/groups/add", post(app::add_group))
        .route("/api/admin/groups/update", post(app::update_group))
        .route("/api/admin/groups/delete", post(app::delete_group))
        // Audit, Leave, Salary, Analytics, Discord, DB Cleaner
        .route("/api/admin/audit-logs", get(audit::get_audit_logs))
        .route("/api/leave/request", post(leave::request_leave))
        .route("/api/leave/review", post(leave::review_leave_status))
        .route("/api/leave/delete", post(leave::delete_leave_item))
        .route("/api/salary/calculate", post(salary::calculate_salary))
        .route("/api/analytics/summary", post(analytics::get_analytics_summary))
        .route("/api/discord/interactions", post(discord_bot::discord_interactions_endpoint))
        .route("/api/admin/db/cleanup-status", get(db_cleaner::get_cleanup_status))
        .route("/api/admin/db/cleanup-config", post(db_cleaner::update_cleanup_config))
        .route("/api/admin/db/clean-now", post(db_cleaner::trigger_clean_now))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("Failed to bind TCP listener");
    info!("Rust backend listening on http://{addr}");
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Server crashed");
}
