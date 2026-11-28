use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::duty_logic::{validate_date_range, MAX_REPORT_RANGE_DAYS};
use crate::error::{ok_with, ApiResponse, AppError};
use crate::services::analytics::{compute_analytics_summary, AnalyticsSummary};
use crate::state::AppState;

type ApiResult<T> = Result<Json<ApiResponse<T>>, AppError>;

#[derive(Deserialize)]
pub struct AnalyticsSummaryReq {
    pub start_date: String,
    pub end_date: String,
}

pub async fn get_analytics_summary(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<AnalyticsSummaryReq>,
) -> ApiResult<AnalyticsSummary> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    if payload.start_date.trim().is_empty() || payload.end_date.trim().is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุช่วงวันที่เริ่มต้นและสิ้นสุด".into()));
    }
    validate_date_range(&payload.start_date, &payload.end_date, MAX_REPORT_RANGE_DAYS)
        .map_err(AppError::BadRequest)?;

    let summary = compute_analytics_summary(&st.db, &payload.start_date, &payload.end_date).await?;
    Ok(ok_with("ประมวลผลสถิติสำเร็จ", summary))
}
