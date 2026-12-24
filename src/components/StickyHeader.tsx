import type {
  OptimizerResults,
  OptimizerState,
  SerpQuotaStatusResponse,
  TabId,
  TravelModeId,
} from '../types/optimizer';
import { formatHours, formatPlaceDisplay, formatUsd } from '../utils/formatters';

interface StickyHeaderProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onSelectCompareMode?: (mode: TravelModeId) => void;
  onRefreshLive: () => void;
  isRefreshingLive: boolean;
  quotaStatus?: SerpQuotaStatusResponse | null;
  state: OptimizerState;
  results: OptimizerResults;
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
  quotaStatus,
  state,
  results,
}: StickyHeaderProps) {
  const { trip, chosenMode } = state;

  const quotaInlineLabel =
    quotaStatus?.status === 'ok'
      ? quotaStatus.quotaReached
        ? `Live searches: ${quotaStatus.used}/${quotaStatus.weekCeiling} ${quotaStatus.week === 'reserve' ? 'reserve' : 'this week'} · unlocks ${quotaStatus.nextUnlockDate}`
        : `Live searches: ${quotaStatus.used}/${quotaStatus.weekCeiling} ${quotaStatus.week === 'reserve' ? 'reserve' : 'this week'} · ${quotaStatus.monthlyUsed}/${quotaStatus.monthlyLimit} month`
      : null;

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
              className="btn-link"
              disabled={isRefreshingLive}
              onClick={onRefreshLive}
            >
              {isRefreshingLive ? 'Refreshing Live Data...' : 'Refresh Live Data'}
            </button>
            {quotaInlineLabel ? (
              <span
                id="header-serpapi-quota"
                className="field-hint tabular-nums"
                style={{ fontSize: '0.78rem' }}
              >
                {quotaInlineLabel}
              </span>
            ) : null}
          </div>
        </div>

        {/* Always-Visible Neutral 3-Column Comparison Strip */}
        <div
          className="masthead-modes-strip tabular-nums"
          role="region"
          aria-label="Live 3-Mode Summary"
        >
          {results.columnOrder.map((col) => {
            const isChosen = chosenMode === col.mode;
            return (
              <button
                key={col.mode}
                id={`masthead-mode-${col.mode}`}
                type="button"
                className={`masthead-mode-cell ${isChosen ? 'chosen' : ''}`}
                onClick={() => {
                  onSelectTab('compare');
                  onSelectCompareMode?.(col.mode);
                }}
              >
                <div className="masthead-mode-head">
                  <span className="masthead-mode-name">{col.label}</span>
                  {isChosen ? <span className="masthead-chosen-tag">CHOSEN</span> : null}
                </div>
                {col.noMatchingFlightsLabel ? (
                  <>
                    <div className="masthead-mode-costs">
                      <span className="masthead-mode-carrier">{col.noMatchingFlightsLabel}</span>
                    </div>
                    <div className="masthead-mode-sub">
                      <span className="masthead-mode-carrier">Adjust Max Stops or enter manual fare</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="masthead-mode-costs">
                      <span className="masthead-cash-val">
                        {formatUsd(col.postCreditCashOutOfPocketUsd)} cash
                      </span>
                      <span className="masthead-cost-sep" aria-hidden="true">
                        /
                      </span>
                      <span className="masthead-net-val">
                        {formatUsd(col.netEffectiveCostUsd)} net
                      </span>
                    </div>
                    <div className="masthead-mode-sub">
                      <span>{formatHours(col.totalTravelHours)}</span>
                      {col.mode === 'drive' && state.drive.includeEnRouteStop ? (
                        <span className="masthead-mode-carrier">
                          {' '}
                          · +2 overnight stops (driving/rest hrs only)
                        </span>
                      ) : null}
                      {col.mode !== 'drive' ? (
                        <span className="masthead-mode-carrier"> · {col.carrierSummaryLabel}</span>
                      ) : null}
                    </div>
                  </>
                )}
              </button>
            );
          })}
        </div>

        {/* Single-Row 4-Tab Bar */}
        <nav className="tab-nav" role="tablist" aria-label="Optimizer Sections">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={isActive}
                className={`tab-item ${isActive ? 'active' : ''}`}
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
