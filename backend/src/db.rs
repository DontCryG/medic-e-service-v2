use reqwest::{Client, Method, RequestBuilder, StatusCode};
use serde::de::DeserializeOwned;
use serde_json::Value;
use crate::error::AppError;

const MAX_SELECT_ALL_PAGES: usize = 50;

/// Thin client for the Supabase REST API (PostgREST).
/// Filters are passed as query pairs, so values are URL-encoded and cannot inject extra filters.
#[derive(Clone)]
pub struct Db {
    http: Client,
    rest_url: String,
    key: String,
}

pub fn eq(v: &str) -> String {
    format!("eq.{v}")
}

pub fn neq(v: &str) -> String {
    format!("neq.{v}")
}

pub fn gte(v: &str) -> String {
    format!("gte.{v}")
}

pub fn lte(v: &str) -> String {
    format!("lte.{v}")
}

pub fn lt(v: &str) -> String {
    format!("lt.{v}")
}

pub fn not_in(v: &str) -> String {
    format!("not.in.({v})")
}

pub fn is_missing_table_error(status: StatusCode, text: &str) -> bool {
    if status == StatusCode::NOT_FOUND {
        return true;
    }
    serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|v| v.get("code").and_then(|c| c.as_str()).map(str::to_owned))
        .is_some_and(|code| matches!(code.as_str(), "PGRST205" | "42P01"))
}

pub fn default_order_column(table: &str) -> &'static str {
    match table {
        "users" | "queue_status" => "discord_id.asc",
        "system_settings" => "key.asc",
        _ => "id.asc",
    }
}

pub fn map_postgrest_error(status: StatusCode, text: &str) -> AppError {
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        if v.get("code").and_then(|c| c.as_str()) == Some("23505") {
            return AppError::Conflict("ข้อมูลซ้ำหรือขัดแย้งกับรายการที่มีอยู่แล้ว".into());
        }
    }
    AppError::Upstream(format!("{status}: {text}"))
}

pub fn parse_content_range_total(header: Option<&str>) -> usize {
    header
        .and_then(|h| h.rsplit_once('/'))
        .and_then(|(_, total)| total.trim().parse::<usize>().ok())
        .unwrap_or(0)
}

impl Db {
    pub fn new(http: Client, supabase_url: &str, key: String) -> Self {
        Self { http, rest_url: format!("{supabase_url}/rest/v1"), key }
    }

    fn req(&self, method: Method, table: &str, query: &[(&str, String)]) -> RequestBuilder {
        self.http
            .request(method, format!("{}/{}", self.rest_url, table))
            .query(query)
            .header("apikey", &self.key)
            .bearer_auth(&self.key)
            .header("Prefer", "return=representation")
    }

    async fn send(rb: RequestBuilder) -> Result<Value, AppError> {
        let res = rb.send().await?;
        let status = res.status();
        let text = res.text().await?;
        if !status.is_success() {
            return Err(map_postgrest_error(status, &text));
        }
        if text.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|e| AppError::Upstream(format!("bad JSON: {e}")))
    }

    pub async fn select<T: DeserializeOwned>(&self, table: &str, query: &[(&str, String)]) -> Result<Vec<T>, AppError> {
        let v = Self::send(self.req(Method::GET, table, query)).await?;
        serde_json::from_value(v).map_err(|e| AppError::Upstream(format!("bad rows from {table}: {e}")))
    }

    /// Fetches all rows across multiple pages (handles PostgREST 1000-row limit)
    pub async fn select_all<T: DeserializeOwned>(&self, table: &str, query: &[(&str, String)]) -> Result<Vec<T>, AppError> {
        let page_size = 1000;
        let has_order = query.iter().any(|(k, _)| *k == "order");
        let mut offset = 0;
        let mut pages = 0;
        let mut all_rows = Vec::new();

        loop {
            if pages >= MAX_SELECT_ALL_PAGES {
                return Err(AppError::BadRequest("ช่วงข้อมูลมีขนาดใหญ่เกินไป กรุณาเลือกช่วงเวลาที่สั้นลง".into()));
            }
            let mut page_query: Vec<(&str, String)> = query.to_vec();
            if !has_order {
                page_query.push(("order", default_order_column(table).into()));
            }
            page_query.push(("limit", page_size.to_string()));
            page_query.push(("offset", offset.to_string()));

            let page: Vec<T> = self.select(table, &page_query).await?;
            let len = page.len();
            all_rows.extend(page);
            pages += 1;

            if len < page_size {
                break;
            }
            offset += page_size;
        }

        Ok(all_rows)
    }

    pub async fn insert(&self, table: &str, body: &Value) -> Result<(), AppError> {
        Self::send(self.req(Method::POST, table, &[]).json(body)).await.map(|_| ())
    }

    pub async fn insert_returning(&self, table: &str, body: &Value) -> Result<Value, AppError> {
        Self::send(self.req(Method::POST, table, &[]).json(body)).await
    }

    pub async fn upsert(&self, table: &str, on_conflict: &str, body: &Value) -> Result<(), AppError> {
        let rb = self
            .http
            .request(Method::POST, format!("{}/{}", self.rest_url, table))
            .query(&[("on_conflict", on_conflict)])
            .header("apikey", &self.key)
            .bearer_auth(&self.key)
            .header("Prefer", "resolution=merge-duplicates,return=representation")
            .json(body);
        Self::send(rb).await.map(|_| ())
    }

    pub async fn upsert_returning(&self, table: &str, on_conflict: &str, body: &Value) -> Result<Value, AppError> {
        let rb = self
            .http
            .request(Method::POST, format!("{}/{}", self.rest_url, table))
            .query(&[("on_conflict", on_conflict)])
            .header("apikey", &self.key)
            .bearer_auth(&self.key)
            .header("Prefer", "resolution=merge-duplicates,return=representation")
            .json(body);
        Self::send(rb).await
    }

    /// Returns how many rows changed (0 = filter matched nothing).
    pub async fn update(&self, table: &str, query: &[(&str, String)], body: &Value) -> Result<usize, AppError> {
        Self::send(self.req(Method::PATCH, table, query).json(body)).await.map(row_count)
    }

    pub async fn update_returning(&self, table: &str, query: &[(&str, String)], body: &Value) -> Result<Value, AppError> {
        Self::send(self.req(Method::PATCH, table, query).json(body)).await
    }

    /// Returns how many rows were deleted.
    pub async fn delete(&self, table: &str, query: &[(&str, String)]) -> Result<usize, AppError> {
        Self::send(self.req(Method::DELETE, table, query)).await.map(row_count)
    }

    /// Bulk delete without deserializing deleted row bodies into memory.
    pub async fn delete_minimal(&self, table: &str, query: &[(&str, String)]) -> Result<usize, AppError> {
        let res = self
            .http
            .request(Method::DELETE, format!("{}/{}", self.rest_url, table))
            .query(query)
            .header("apikey", &self.key)
            .bearer_auth(&self.key)
            .header("Prefer", "return=minimal,count=exact")
            .send()
            .await?;
        let status = res.status();
        let content_range = res
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let text = res.text().await?;
        if !status.is_success() {
            return Err(map_postgrest_error(status, &text));
        }
        Ok(parse_content_range_total(content_range.as_deref()))
    }

    /// Bulk delete on an optional/legacy table; ignores missing-table 404/PGRST205 errors.
    pub async fn delete_minimal_if_exists(
        &self,
        table: &str,
        query: &[(&str, String)],
    ) -> Result<usize, AppError> {
        let res = self
            .http
            .request(Method::DELETE, format!("{}/{}", self.rest_url, table))
            .query(query)
            .header("apikey", &self.key)
            .bearer_auth(&self.key)
            .header("Prefer", "return=minimal,count=exact")
            .send()
            .await?;
        let status = res.status();
        let content_range = res
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let text = res.text().await?;
        if !status.is_success() {
            if is_missing_table_error(status, &text) {
                return Ok(0);
            }
            return Err(map_postgrest_error(status, &text));
        }
        Ok(parse_content_range_total(content_range.as_deref()))
    }
}

fn row_count(v: Value) -> usize {
    v.as_array().map_or(0, |a| a.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::StatusCode;

    #[test]
    fn postgrest_unique_violation_maps_to_conflict() {
        let body = r#"{"code":"23505","message":"duplicate key value violates unique constraint"}"#;
        let err = map_postgrest_error(StatusCode::CONFLICT, body);
        assert!(matches!(err, AppError::Conflict(_)));

        let other = map_postgrest_error(StatusCode::INTERNAL_SERVER_ERROR, "boom");
        assert!(matches!(other, AppError::Upstream(_)));
    }

    #[test]
    fn content_range_parser_extracts_total_count() {
        assert_eq!(parse_content_range_total(Some("0-9/42")), 42);
        assert_eq!(parse_content_range_total(Some("*/15")), 15);
        assert_eq!(parse_content_range_total(Some("*/0")), 0);
        assert_eq!(parse_content_range_total(Some("0-0/*")), 0);
        assert_eq!(parse_content_range_total(None), 0);
    }

    #[test]
    fn default_order_column_handles_non_id_primary_keys() {
        assert_eq!(default_order_column("users"), "discord_id.asc");
        assert_eq!(default_order_column("queue_status"), "discord_id.asc");
        assert_eq!(default_order_column("system_settings"), "key.asc");
        assert_eq!(default_order_column("duty_logs"), "id.asc");
    }

    #[test]
    fn missing_table_error_detection_matches_only_missing_relations() {
        assert!(is_missing_table_error(StatusCode::NOT_FOUND, ""));
        assert!(is_missing_table_error(
            StatusCode::BAD_REQUEST,
            r#"{"code":"PGRST205","message":"Could not find the table"}"#
        ));
        assert!(is_missing_table_error(
            StatusCode::BAD_REQUEST,
            r#"{"code":"42P01","message":"relation does not exist"}"#
        ));
        assert!(!is_missing_table_error(
            StatusCode::CONFLICT,
            r#"{"code":"23503","message":"foreign key violation"}"#
        ));
    }
}
