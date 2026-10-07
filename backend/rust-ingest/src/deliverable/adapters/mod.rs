//! Code adapters extending the config-driven extractor.
//! Registration order mirrors `app/ingest/extractors/registry.py`.

pub mod cod_drone_trip_gen;
pub mod cod_form_utils;
pub mod extract_util;
pub mod cod_gap_study;
pub mod la_od_peds_bikes;
pub mod legacy_parse;
pub mod ms3_ped_crosswalk;
pub mod nds_adt_speed;
pub mod nds_average_daily;
pub mod nds_crosswalk;
pub mod nds_screenline_bikes_peds;
pub mod nyc_vehicle_class;
pub mod nycdot_grid;
pub mod nycdot_bikes_ebikes_grid;
pub mod nycdot_peds_grid;
pub mod nycdot_peds_masterlist;
pub mod nycdot_tmc_grid;
pub mod nycdot_volume;
pub mod nys_dtbpi_intervals;
pub mod parsed_bridge;
pub mod prn_fixed_width;

use crate::deliverable::types::DeliverableExtractor;

use cod_drone_trip_gen::CodDroneTripGenAdapter;
use cod_gap_study::CodGapStudyAdapter;
use la_od_peds_bikes::LaOdPedsBikesAdapter;
use legacy_parse::LegacyParseAdapter;
use ms3_ped_crosswalk::Ms3PedCrosswalkAdapter;
use nds_adt_speed::NdsAdtSpeedAdapter;
use nds_average_daily::NdsAverageDailyAdapter;
use nds_screenline_bikes_peds::NdsScreenlineBikesPedsAdapter;
use nyc_vehicle_class::NycVehicleClassAdapter;
use nycdot_bikes_ebikes_grid::NycdotBikesEbikesGridAdapter;
use nycdot_peds_grid::NycdotPedsGridAdapter;
use nycdot_peds_masterlist::NycdotPedsMasterlistAdapter;
use nycdot_tmc_grid::NycdotTmcGridAdapter;
use nycdot_volume::NycdotVolumeAdapter;
use nys_dtbpi_intervals::NysDtbpiIntervalsAdapter;
use prn_fixed_width::PrnFixedWidthAdapter;

pub fn code_adapters() -> Vec<Box<dyn DeliverableExtractor>> {
    vec![
        Box::new(Ms3PedCrosswalkAdapter),
        Box::new(LaOdPedsBikesAdapter),
        Box::new(NdsScreenlineBikesPedsAdapter),
        Box::new(NysDtbpiIntervalsAdapter),
        Box::new(NdsAverageDailyAdapter),
        Box::new(NdsAdtSpeedAdapter),
        Box::new(CodDroneTripGenAdapter),
        Box::new(CodGapStudyAdapter),
        Box::new(NycdotTmcGridAdapter),
        Box::new(NycdotPedsGridAdapter),
        Box::new(NycdotPedsMasterlistAdapter),
        Box::new(NycdotBikesEbikesGridAdapter),
        Box::new(NycdotVolumeAdapter),
        Box::new(NycVehicleClassAdapter),
        Box::new(PrnFixedWidthAdapter),
        Box::new(LegacyParseAdapter),
    ]
}
