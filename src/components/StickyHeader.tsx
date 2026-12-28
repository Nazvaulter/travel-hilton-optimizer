import {
  getActiveFlightTierLabel,
  getActiveFlyColumn,
  type FlightTierSelectionSummary,
} from '../state/useOptimizerState';
import type {
  OptimizerResults,
  OptimizerState,
  TabId,
  TopLevelTravelMode,
} from '../types/optimizer';
import { formatHours, formatPlaceDisplay, formatUsd } from '../utils/formatters';

interface StickyHeaderProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onSelectCompareMode?: (mode: TopLevelTravelMode) => void;
  onRefreshLive: () => void;
  isRefreshingLive: boolean;
  state: OptimizerState;
  results: OptimizerResults;
  flightSelection?: FlightTierSelectionSummary;
}

const TABS: { id: TabId; desktopLabel: string; mobileLabel: string }[] = [
  { id: 'setup', desktopLabel: 'Trip Setup', mobileLabel: 'Setup' },
  { id: 'compare', desktopLabel: 'Cost Comparison', mobileLabel: 'Compare' },
  { id: 'hilton', desktopLabel: 'Hilton & Surpass', mobileLabel: 'Hilton' },
  { id: 'summary', desktopLabel: 'Decision Summary', mobileLabel: 'Summary' },
];

export function StickyHeader({
  activeTab,
  onSelectTab,
  onSelectCompareMode,
  onRefreshLive,
  isRefreshingLive,
  state,
  results,
}: StickyHeaderProps) {
  const { trip, chosenMode, flightFareTier } = state;
  const isFamilyStay = trip.lodgingMode === 'family';
  const driveCol = results.columns.drive;
  const flyCol = getActiveFlyColumn(state, results);
  const tierLabel = getActiveFlightTierLabel(flightFareTier);

  const tabs = TABS.map((tab) =>
    tab.id === 'hilton' && isFamilyStay
      ? { id: tab.id, desktopLabel: 'Hilton (Skipped)', mobileLabel: 'Hilton (Skipped)' }
      : tab,
  );

  return (
    <header className="masthead">
      <div className="masthead-inner">
        <div className="masthead-top">
          <h1 className="masthead-title">Travel Cost &amp; Hilton Honors Optimizer</h1>

          <div className="masthead-meta tabular-nums">
            <span className="masthead-trip-summary">
              {formatPlaceDisplay(trip.origin) || 'Origin'} →{' '}
              {formatPlaceDisplay(trip.destination) || 'Destination'} · {trip.nights}N ·{' '}
              {trip.travelers} {trip.travelers === 1 ? 'Adult' : 'Adults'}
            </span>
            <button
              id="btn-refresh-live-data"
              type="button"
              className="btn-link no-print"
              disabled={isRefreshingLive}
              onClick={onRefreshLive}
            >
              {isRefreshingLive ? 'Refreshing Live Data...' : 'Refresh Live Data'}
            </button>
          </div>
        </div>

        {/* Always-Visible Clean 2-Column Comparison Strip: DRIVE | FLY */}
        <div
          className="masthead-modes-strip masthead-modes-strip-2 tabular-nums no-print"
          role="region"
          aria-label="Live Drive vs Fly Summary"
        >
          {/* DRIVE Column */}
          <button
            id="masthead-mode-drive"
            type="button"
            className={`masthead-mode-cell ${chosenMode === 'drive' ? 'chosen' : ''}`}
            onClick={() => {
              onSelectTab('compare');
              onSelectCompareMode?.('drive');
            }}
          >
            <div className="masthead-mode-head">
              <span className="masthead-mode-name">DRIVE</span>
              <span className="masthead-mode-tags">
                {chosenMode === 'drive' ? <span className="masthead-chosen-tag">Chosen</span> : null}
              </span>
            </div>
            <div className="masthead-mode-costs">
              <span className="masthead-cash-val">
                {formatUsd(driveCol.postCreditCashOutOfPocketUsd)} cash
              </span>
              <span className="masthead-net-val">
                ({formatUsd(driveCol.netEffectiveCostUsd)} effective)
              </span>
              <span className="masthead-mode-rtline">
                <span className="masthead-rt-tag">RT total</span>
                {trip.travelers === 2 ? (
                  <span className="masthead-per-person">
                    {' '}· {formatUsd(driveCol.netEffectiveCostUsd / 2)}/ea
                  </span>
                ) : null}
              </span>
            </div>
            <div className="masthead-mode-sub">
              <span>{formatHours(driveCol.totalTravelHours)} RT</span>
              {state.drive.includeEnRouteStop ? (
                <span className="masthead-mode-carrier">
                  {' '}
                  · +2 overnight stops (driving/rest hrs only)
                </span>
              ) : null}
            </div>
          </button>

          {/* FLY Column */}
          <button
            id="masthead-mode-fly"
            type="button"
            className={`masthead-mode-cell ${chosenMode === 'fly' ? 'chosen' : ''}`}
            onClick={() => {
              onSelectTab('compare');
              onSelectCompareMode?.('fly');
            }}
          >
            <div className="masthead-mode-head">
              <span className="masthead-mode-name">
                FLY <span className="masthead-tier-sublabel">· {tierLabel}</span>
              </span>
              <span className="masthead-mode-tags">
                {chosenMode === 'fly' ? <span className="masthead-chosen-tag">Chosen</span> : null}
              </span>
            </div>
            {flyCol.noMatchingFlightsLabel ? (
              <>
                <div className="masthead-mode-costs">
                  <span className="masthead-mode-carrier">{flyCol.noMatchingFlightsLabel}</span>
                </div>
                <div className="masthead-mode-sub">
                  <span className="masthead-mode-carrier">Adjust Max Stops or enter manual fare</span>
                </div>
              </>
            ) : flyCol.isUnpricedFlight ? (
              <>
                <div className="masthead-mode-costs">
                  <span className="masthead-unpriced-val">Enter airfare or refresh</span>
                </div>
                <div className="masthead-mode-sub">
                  <span className="masthead-mode-carrier">Refresh Live Data or enter manual fare</span>
                </div>
              </>
            ) : (
              <>
                <div className="masthead-mode-costs">
                  <span className="masthead-cash-val">
                    {formatUsd(flyCol.postCreditCashOutOfPocketUsd)} cash
                  </span>
                  <span className="masthead-net-val">
                    ({formatUsd(flyCol.netEffectiveCostUsd)} effective)
                  </span>
                  <span className="masthead-mode-rtline">
                    <span className="masthead-rt-tag">RT total</span>
                    {trip.travelers === 2 ? (
                      <span className="masthead-per-person">
                        {' '}· {formatUsd(flyCol.netEffectiveCostUsd / 2)}/ea
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="masthead-mode-sub">
                  <span>{formatHours(flyCol.totalTravelHours)} RT door-to-door</span>
                  <span className="masthead-mode-carrier"> · {flyCol.carrierSummaryLabel}</span>
                </div>
              </>
            )}
          </button>
        </div>

        {/* Single-Row 4-Tab Bar */}
        <nav className="tab-nav" role="tablist" aria-label="Optimizer Sections">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            const isSkipped = tab.id === 'hilton' && isFamilyStay;
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={isActive}
                className={`tab-item ${isActive ? 'active' : ''} ${isSkipped ? 'tab-skipped' : ''}`}
                onClick={() => onSelectTab(tab.id)}
              >
                <span className="tab-label-full">{tab.desktopLabel}</span>
                <span className="tab-label-short">{tab.mobileLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
