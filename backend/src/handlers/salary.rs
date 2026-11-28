use std::sync::Arc;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::duty_logic::{validate_date_range, MAX_REPORT_RANGE_DAYS};
use crate::error::{ok_with, ApiResponse, AppError};
use crate::services::salary::{calculate_payroll, SalarySummaryResponse};
use crate::state::AppState;

type ApiResult<T> = Result<Json<ApiResponse<T>>, AppError>;

#[derive(Deserialize)]
pub struct CalculateSalaryReq {
    pub start_date: String,
    pub end_date: String,
}

pub async fn calculate_salary(
    State(st): State<Arc<AppState>>,
    user: AuthUser,
    Json(payload): Json<CalculateSalaryReq>,
) -> ApiResult<SalarySummaryResponse> {
    if !user.is_admin() {
        return Err(AppError::Forbidden);
    }
    if payload.start_date.trim().is_empty() || payload.end_date.trim().is_empty() {
        return Err(AppError::BadRequest("กรุณาระบุช่วงวันที่เริ่มต้นและสิ้นสุด".into()));
    }
    validate_date_range(&payload.start_date, &payload.end_date, MAX_REPORT_RANGE_DAYS)
        .map_err(AppError::BadRequest)?;

    let summary = calculate_payroll(&st.db, &payload.start_date, &payload.end_date).await?;
    Ok(ok_with("คำนวณเงินเดือนสำเร็จ", summary))
}
