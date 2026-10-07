//! Write rows into Postgres using binary COPY (the fast path).
//!
//! Same columns as Python's `copy_models.py`. We skip created_at / modified_*
//! so the database defaults fill them — same behavior as the old Python path.

use std::collections::HashMap;

use anyhow::{Context, Result};
use tokio_postgres::binary_copy::BinaryCopyInWriter;
use tokio_postgres::types::Type;
use tokio_postgres::{Client, NoTls, Transaction};
use uuid::Uuid;

use crate::rows::{DelivJobTransRow, DelivTransObjectRow, DimJobTransRow, JobTransRow, TransObjectRow};

pub async fn connect(database_url: &str, schema: &str) -> Result<Client> {
    let (client, connection) = tokio_postgres::connect(database_url, NoTls)
        .await
        .context("failed to connect to Postgres")?;
    tokio::spawn(async move {
        if let Err(err) = connection.await {
            eprintln!("ingest-worker: postgres connection error: {err}");
        }
    });
    let set_path = format!("SET search_path TO {schema}");
    client
        .batch_execute(&set_path)
        .await
        .context("failed to set search_path")?;
    Ok(client)
}

/// Load vehicle type codes → UUIDs once (cached for later jobs).
pub async fn load_vehicle_type_map(client: &Client) -> Result<HashMap<String, Uuid>> {
    let rows = client
        .query(
            "SELECT vehicle_type_id, type_code, legacy_codes FROM dim_vehicle_type WHERE is_active = true",
            &[],
        )
        .await
        .context("failed to load dim_vehicle_type")?;

    let mut map = HashMap::new();
    for row in rows {
        let vehicle_type_id: Uuid = row.get(0);
        let type_code: String = row.get(1);
        map.insert(type_code.to_uppercase(), vehicle_type_id);
        if let Ok(Some(legacy_codes)) = row.try_get::<_, Option<serde_json::Value>>(2) {
            if let Some(items) = legacy_codes.as_array() {
                for item in items {
                    if let Some(code) = item.as_str() {
                        map.entry(code.to_uppercase()).or_insert(vehicle_type_id);
                    }
                }
            }
        }
    }
    Ok(map)
}

pub async fn write_file_batch(
    client: &mut Client,
    schema: &str,
    header: &DimJobTransRow,
    job_rows: &[JobTransRow],
    object_rows: &[TransObjectRow],
) -> Result<()> {
    let txn = client
        .transaction()
        .await
        .context("failed to start transaction")?;

    copy_dim_job_trans(&txn, schema, header).await?;
    copy_tbl_job_trans(&txn, schema, job_rows).await?;
    copy_tbl_trans_object(&txn, schema, object_rows).await?;

    txn.commit().await.context("failed to commit transaction")?;
    Ok(())
}

/// COPY fact rows only (no dim_job_trans). Used by BT / MetroCount / row_copy.
pub async fn write_job_object_rows(
    client: &mut Client,
    schema: &str,
    job_rows: &[JobTransRow],
    object_rows: &[TransObjectRow],
) -> Result<()> {
    let txn = client
        .transaction()
        .await
        .context("failed to start transaction")?;

    copy_tbl_job_trans(&txn, schema, job_rows).await?;
    copy_tbl_trans_object(&txn, schema, object_rows).await?;

    txn.commit().await.context("failed to commit transaction")?;
    Ok(())
}

async fn copy_dim_job_trans(txn: &Transaction<'_>, schema: &str, row: &DimJobTransRow) -> Result<()> {
    let columns = [
        "trans_id",
        "parent_trans_id",
        "trans_type",
        "proj_id",
        "source",
        "capture_date",
        "file_name",
        "parsing_method",
        "parse_date",
        "payload",
        "created_by",
    ];
    let types = [
        Type::UUID,
        Type::UUID,
        Type::TEXT,
        Type::UUID,
        Type::TEXT,
        Type::TIMESTAMP,
        Type::TEXT,
        Type::TEXT,
        Type::TIMESTAMPTZ,
        Type::JSONB,
        Type::TEXT,
    ];
    let sink = txn
        .copy_in(&copy_sql(schema, "dim_job_trans", &columns))
        .await
        .context("COPY dim_job_trans failed to start")?;
    let writer = BinaryCopyInWriter::new(sink, &types);
    tokio::pin!(writer);
    writer
        .as_mut()
        .write(&[
            &row.trans_id,
            &row.parent_trans_id,
            &row.trans_type,
            &row.proj_id,
            &row.source,
            &row.capture_date,
            &row.file_name,
            &row.parsing_method,
            &row.parse_date,
            &row.payload,
            &row.created_by,
        ])
        .await
        .context("COPY dim_job_trans row write failed")?;
    writer.finish().await.context("COPY dim_job_trans finish failed")?;
    Ok(())
}

async fn copy_tbl_job_trans(txn: &Transaction<'_>, schema: &str, rows: &[JobTransRow]) -> Result<()> {
    let columns = [
        "job_txn_id",
        "trans_id",
        "loc_id",
        "zone_index",
        "trajectory_index",
        "sequence_index",
        "start_frame",
        "end_frame",
        "lane",
        "track_points_count",
        "wheel_records_count",
        "interval_start",
        "payload",
        "created_by",
    ];
    let types = [
        Type::UUID,
        Type::UUID,
        Type::UUID,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::INT4,
        Type::TIMESTAMP,
        Type::TEXT,
        Type::TEXT,
    ];
    let sink = txn
        .copy_in(&copy_sql(schema, "tbl_job_trans", &columns))
        .await
        .context("COPY tbl_job_trans failed to start")?;
    let writer = BinaryCopyInWriter::new(sink, &types);
    tokio::pin!(writer);
    for row in rows {
        writer
            .as_mut()
            .write(&[
                &row.job_txn_id,
                &row.trans_id,
                &row.loc_id,
                &row.zone_index,
                &row.trajectory_index,
                &row.sequence_index,
                &row.start_frame,
                &row.end_frame,
                &row.lane,
                &row.track_points_count,
                &row.wheel_records_count,
                &row.interval_start,
                &row.payload,
                &row.created_by,
            ])
            .await
            .context("COPY tbl_job_trans row write failed")?;
    }
    writer.finish().await.context("COPY tbl_job_trans finish failed")?;
    Ok(())
}

async fn copy_tbl_trans_object(txn: &Transaction<'_>, schema: &str, rows: &[TransObjectRow]) -> Result<()> {
    let columns = [
        "trans_obj_id",
        "job_txn_id",
        "entry_name",
        "exit_name",
        "movement",
        "confidence_value",
        "types",
        "vehicle_type_id",
        "count_value",
        "speed",
    ];
    let types = [
        Type::UUID,
        Type::UUID,
        Type::TEXT,
        Type::TEXT,
        Type::TEXT,
        Type::FLOAT8,
        Type::TEXT,
        Type::UUID,
        Type::INT4,
        Type::FLOAT8,
    ];
    let sink = txn
        .copy_in(&copy_sql(schema, "tbl_trans_object", &columns))
        .await
        .context("COPY tbl_trans_object failed to start")?;
    let writer = BinaryCopyInWriter::new(sink, &types);
    tokio::pin!(writer);
    for row in rows {
        writer
            .as_mut()
            .write(&[
                &row.trans_obj_id,
                &row.job_txn_id,
                &row.entry_name,
                &row.exit_name,
                &row.movement,
                &row.confidence_value,
                &row.types,
                &row.vehicle_type_id,
                &row.count_value,
                &row.speed,
            ])
            .await
            .context("COPY tbl_trans_object row write failed")?;
    }
    writer.finish().await.context("COPY tbl_trans_object finish failed")?;
    Ok(())
}

/// COPY deliverable interval + fact rows (Python parse path).
pub async fn write_deliverable_facts(
    client: &mut Client,
    schema: &str,
    job_rows: &[DelivJobTransRow],
    object_rows: &[DelivTransObjectRow],
) -> Result<()> {
    let txn = client
        .transaction()
        .await
        .context("failed to start transaction")?;

    copy_tbl_deliv_job_trans(&txn, schema, job_rows).await?;
    copy_tbl_deliv_object(&txn, schema, object_rows).await?;

    txn.commit().await.context("failed to commit transaction")?;
    Ok(())
}

async fn copy_tbl_deliv_job_trans(txn: &Transaction<'_>, schema: &str, rows: &[DelivJobTransRow]) -> Result<()> {
    let columns = [
        "job_txn_id",
        "trans_id",
        "loc_id",
        "interval_start",
        "payload",
        "created_by",
    ];
    let types = [
        Type::UUID,
        Type::UUID,
        Type::UUID,
        Type::TIMESTAMPTZ,
        Type::TEXT,
        Type::TEXT,
    ];
    let sink = txn
        .copy_in(&copy_sql(schema, "tbl_deliv_job_trans", &columns))
        .await
        .context("COPY tbl_deliv_job_trans failed to start")?;
    let writer = BinaryCopyInWriter::new(sink, &types);
    tokio::pin!(writer);
    for row in rows {
        writer
            .as_mut()
            .write(&[
                &row.job_txn_id,
                &row.trans_id,
                &row.loc_id,
                &row.interval_start,
                &row.payload,
                &row.created_by,
            ])
            .await
            .context("COPY tbl_deliv_job_trans row write failed")?;
    }
    writer.finish().await.context("COPY tbl_deliv_job_trans finish failed")?;
    Ok(())
}

async fn copy_tbl_deliv_object(txn: &Transaction<'_>, schema: &str, rows: &[DelivTransObjectRow]) -> Result<()> {
    let columns = [
        "trans_obj_id",
        "job_txn_id",
        "entry_name",
        "exit_name",
        "movement",
        "vehicle_type_id",
        "count_value",
        "speed",
    ];
    let types = [
        Type::UUID,
        Type::UUID,
        Type::TEXT,
        Type::TEXT,
        Type::TEXT,
        Type::UUID,
        Type::INT4,
        Type::FLOAT8,
    ];
    let sink = txn
        .copy_in(&copy_sql(schema, "tbl_deliv_object", &columns))
        .await
        .context("COPY tbl_deliv_object failed to start")?;
    let writer = BinaryCopyInWriter::new(sink, &types);
    tokio::pin!(writer);
    for row in rows {
        writer
            .as_mut()
            .write(&[
                &row.trans_obj_id,
                &row.job_txn_id,
                &row.entry_name,
                &row.exit_name,
                &row.movement,
                &row.vehicle_type_id,
                &row.count_value,
                &row.speed,
            ])
            .await
            .context("COPY tbl_deliv_object row write failed")?;
    }
    writer.finish().await.context("COPY tbl_deliv_object finish failed")?;
    Ok(())
}

fn copy_sql(schema: &str, table: &str, columns: &[&str]) -> String {
    format!(
        "COPY {schema}.{table} ({}) FROM STDIN BINARY",
        columns.join(", ")
    )
}
