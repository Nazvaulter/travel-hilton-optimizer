import { useState } from 'react';
import { HILTON_2026_POLICY_FLAGS } from '../constants/hilton2026';
import type {
  FlightsApiResponse,
  HotelsApiResponse,
  OptimizerResults,
  OptimizerState,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
} from '../types/optimizer';

interface DataProvenanceFooterProps {
  state: OptimizerState;
  results: OptimizerResults;
  flightsData: FlightsApiResponse | null;
  hotelsData: HotelsApiResponse | null;
  quotaStatus?: SerpQuotaStatusResponse | null;
  quotaNotice?: SerpQuotaExceededPayload | null;
  lastRefreshedAt: string | null;
}

export function DataProvenanceFooter({
  state,
  results,
  flightsData,
  hotelsData,
  quotaStatus,
  quotaNotice,
  lastRefreshedAt,
}: DataProvenanceFooterProps) {
  const [expanded, setExpanded] = useState(false);

  const routeSourceTag =
    state.trip.routeMeasureSource === 'live_route'
      ? 'Estimated highway route'
      : state.trip.routeMeasureSource === 'manual'
        ? 'Custom distance'
        : 'Estimated route';

  const rawGasLabel = state.assumptions.gasPriceProvenanceLabel ?? '';
  const gasTag =
    state.assumptions.gasPriceSource === 'eia_live'
      ? rawGasLabel || 'Live weekly gas average'
      : state.assumptions.gasPriceSource === 'manual'
        ? 'Custom gas price'
        : rawGasLabel && !/SET EIA KEY|REGIONAL BASELINE/i.test(rawGasLabel)
          ? rawGasLabel
          : 'Est. gas price';

  const activeFlightSlot =
    state.flightFareTier === 'budget' ? state.flyBudget : state.flyStandard;
  const activeSlotHasLiveFare =
    activeFlightSlot.fareSource === 'live_serpapi' &&
    activeFlightSlot.roundTripFarePerPerson > 0;
  const flightsDataMatchesActivePair =
    flightsData?.status === 'ok' &&
    flightsData.departureId === state.trip.originAirportIata &&
    flightsData.arrivalId === state.trip.destAirportIata &&
    ((flightsData.allItineraries?.length ?? 0) > 0 ||
      flightsData.budgetItineraries.length > 0 ||
      flightsData.standardItineraries.length > 0);

  const flightsTag =
    activeSlotHasLiveFare && flightsDataMatchesActivePair
      ? `${flightsData!.cached ? 'CACHED' : 'LIVE'} · GOOGLE FLIGHTS (SERPAPI · ${flightsData!.departureId}–${flightsData!.arrivalId})`
      : activeSlotHasLiveFare
        ? 'LIVE · GOOGLE FLIGHTS'
        : 'MANUAL · ENTER LIVE FARE';

  const hotelsTag =
    hotelsData?.status === 'ok' && hotelsData.properties.length > 0
      ? `${hotelsData.cached ? 'CACHED' : 'LIVE'} · GOOGLE HOTELS (SERPAPI · ${hotelsData.properties.length} PROPERTIES)`
      : state.hilton.rateSource === 'live_serpapi'
        ? 'LIVE · GOOGLE HOTELS'
        : state.hilton.rateSource === 'brand_tier_estimate'
          ? 'ESTIMATED · BRAND AVG'
          : 'MANUAL · ENTER HOTEL RATE';

  const cardWaiversActive: string[] = [];
  if (results.columns.fly_budget.checkedBagWaiverLabel) {
    cardWaiversActive.push(`Fly Budget (${results.columns.fly_budget.checkedBagWaiverLabel})`);
  }
  if (results.columns.fly_standard.checkedBagWaiverLabel) {
    cardWaiversActive.push(`Fly Standard (${results.columns.fly_standard.checkedBagWaiverLabel})`);
  }

  const quotaFooterLabel =
    quotaStatus?.status === 'ok'
      ? `Live searches: ${quotaStatus.used}/${quotaStatus.weekCeiling} ${quotaStatus.week === 'reserve' ? 'reserve' : 'this week'} · ${quotaStatus.monthlyUsed}/${quotaStatus.monthlyLimit} month`
      : null;

  return (
    <footer className="provenance-footer no-print">
      <div className="provenance-footer-inner">
        <div className="provenance-footer-bar">
          <button
            id="btn-toggle-provenance"
            type="button"
            className="disclosure-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? '- Hide Usage & Data Status' : '+ Usage & Data Status'}
          </button>

          <div className="provenance-badges-inline tabular-nums">
            <span className="provenance-tag">{routeSourceTag}</span>
            <span className="provenance-sep" aria-hidden="true">
              ·
            </span>
            <span className="provenance-tag">{gasTag}</span>
            <span className="provenance-sep" aria-hidden="true">
              ·
            </span>
            <span className="provenance-tag">
              {state.assumptions.useIrsStandardRate
                ? 'IRS IR-2026-29 ($0.76/mi)'
                : '2026 Hilton / Surpass Rules'}
            </span>
          </div>
        </div>
        {quotaNotice ? (
          <div
            id="footer-quota-reached-note"
            className="field-hint tabular-nums"
            style={{ paddingTop: '0.35rem' }}
          >
            Weekly live search limit reached ({quotaNotice.used}/{quotaNotice.weekCeiling}
            {quotaNotice.week === 'reserve' ? ' reserve' : ` Week ${quotaNotice.week}`};{' '}
            {quotaNotice.monthlyUsed}/{quotaNotice.monthlyLimit} month). Showing cached or manual
            rates; next weekly allotment unlocks {quotaNotice.nextUnlockDate}.
          </div>
        ) : null}

        {expanded ? (
          <div className="provenance-drawer paper-panel">
            {quotaFooterLabel ? (
              <div
                id="footer-serpapi-quota"
                className="editorial-note tabular-nums"
                style={{ marginBottom: '1rem', padding: '0.6rem 0.85rem' }}
              >
                <strong>Search Usage:</strong> {quotaFooterLabel}
                {quotaStatus?.quotaReached && quotaStatus.nextUnlockDate
                  ? ` · Next allotment unlocks ${quotaStatus.nextUnlockDate}`
                  : ''}
              </div>
            ) : null}
            <div className="grid-2" style={{ gap: '1rem 1.75rem' }}>
              <div>
                <div className="provenance-item-title">Highway Distance &amp; Drive Time</div>
                <div className="provenance-item-tag">{routeSourceTag}</div>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                  Highway route distance and drive time estimate (6-hour cache) with automatic
                  distance fallback when offline.
                </p>
              </div>

              <div>
                <div className="provenance-item-title">Retail Gasoline Prices</div>
                <div className="provenance-item-tag">{gasTag}</div>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                  Estimated regional average fuel price mapped to your origin and destination states
                  (or live weekly U.S. EIA average when available).
                </p>
              </div>

              <div>
                <div className="provenance-item-title">Airfare &amp; Hotel Rates</div>
                <div className="provenance-item-tag">
                  {flightsTag} | {hotelsTag}
                </div>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                  Queried server-side via SerpApi Google Flights (<code>/api/flights</code>) &amp;
                  Google Hotels (<code>/api/hotels</code>, 6-hour cache). When live search is
                  unavailable, rates display explicit MANUAL provenance with pre-filled deep links.
                </p>
              </div>

              <div>
                <div className="provenance-item-title">Federal Mileage, Bags &amp; 2026 Hilton Rules</div>
                <div className="provenance-item-tag">
                  {HILTON_2026_POLICY_FLAGS.irsMileageCitation}
                </div>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                  2026 Hilton Honors portfolio tiers (10x vs. 5x for Tru, Home2, Homewood Suites,
                  Spark), Amex Surpass 12x/6x/4x/3x &amp; $50/qtr credit, and carrier bag waivers
                  {cardWaiversActive.length > 0 ? `: ${cardWaiversActive.join(', ')}.` : '.'}
                </p>
              </div>
            </div>

            {lastRefreshedAt ? (
              <div className="field-hint tabular-nums" style={{ marginTop: '0.85rem' }}>
                Last updated: {new Date(lastRefreshedAt).toLocaleString()}
                {activeSlotHasLiveFare && flightsDataMatchesActivePair
                  ? flightsData?.cached
                    ? ' (flight quote served from 6h cache)'
                    : ' (live flight quote)'
                  : ''}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </footer>
  );
}
