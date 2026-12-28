import { useState } from 'react';
import type { OptimizerResults, OptimizerState } from '../types/optimizer';
import { formatUsd } from '../utils/formatters';
import type { AnalyticalTakeawaysContent } from '../utils/summaryTakeaways';
import {
  buildTimeTradeoffInfographicModel,
  type TimeTradeoffViewMode,
} from '../utils/timeTradeoffInfographicModel';

interface TimeTradeoffInfographicProps {
  state: OptimizerState;
  results: OptimizerResults;
  takeaways?: AnalyticalTakeawaysContent;
  initialViewMode?: TimeTradeoffViewMode;
}

export function TimeTradeoffInfographic({
  state,
  results,
  takeaways,
  initialViewMode = 'round_trip',
}: TimeTradeoffInfographicProps) {
  const [viewMode, setViewMode] = useState<TimeTradeoffViewMode>(initialViewMode);
  const model = buildTimeTradeoffInfographicModel(state, results, viewMode, takeaways);

  return (
    <section
      id="summary-time-tradeoff-infographic"
      className="paper-panel time-tradeoff-infographic tabular-nums"
      aria-label="Time Trade-Off Infographic (Drive vs. Fly)"
    >
      {/* Card Header + Round-trip | One-way Toggle */}
      <div className="tti-header">
        <div className="tti-header-titles">
          <span className="section-eyebrow" style={{ marginBottom: 0 }}>
            Time Trade-Off (Drive vs. Fly)
          </span>
          <span className="tti-header-sub">{model.barScaleCaption}</span>
          <span className="tti-print-scale-label">
            View: {model.viewModeLabel} ({model.nights}-night stay = {model.stayHours} hrs)
          </span>
        </div>

        <div
          className="segmented segmented-compact tti-scale-toggle no-print"
          role="group"
          aria-label="Travel duration scale"
        >
          <button
            id="btn-tti-round-trip"
            type="button"
            className={`seg-btn ${viewMode === 'round_trip' ? 'active' : ''}`}
            aria-pressed={viewMode === 'round_trip'}
            onClick={() => setViewMode('round_trip')}
          >
            Round-trip
          </button>
          <button
            id="btn-tti-one-way"
            type="button"
            className={`seg-btn ${viewMode === 'one_way' ? 'active' : ''}`}
            aria-pressed={viewMode === 'one_way'}
            onClick={() => setViewMode('one_way')}
          >
            One-way
          </button>
        </div>
      </div>

      {/* Block 1: Proportional Stay-Time Bars */}
      <div className="tti-block" aria-label="Proportional Stay-Time Comparison">
        <div className="tti-block-head">
          <h3 className="tti-block-title">Travel Time vs. Stay Length</h3>
          <div className="tti-legend" aria-hidden="true">
            <span className="tti-legend-item">
              <span className="tti-swatch tti-swatch--highway" />
              Highway
            </span>
            <span className="tti-legend-item">
              <span className="tti-swatch tti-swatch--buffer" />
              Stops &amp; buffer
            </span>
            {!model.flyUnavailable ? (
              <span className="tti-legend-item">
                <span className="tti-swatch tti-swatch--fly" />
                Fly door-to-door
              </span>
            ) : null}
          </div>
        </div>

        <div className="tti-bars-stack">
          {/* Drive Row */}
          <div className="tti-bar-item">
            <div className="tti-bar-meta">
              <span className="tti-mode-label">Drive</span>
              <span className="tti-bar-stats">
                <strong>{model.drive.durationLabel}</strong>
                <span className="tti-stat-sep" aria-hidden="true">
                  {' '}
                  ·{' '}
                </span>
                <span>{model.drive.stayShareLabel}</span>
              </span>
            </div>

            <div
              className="tti-bar-track"
              role="img"
              aria-label={`Drive ${model.viewModeLabel.toLowerCase()} travel time: ${model.drive.durationLabel}, ${model.drive.stayShareLabel}. Includes ${model.drive.highwayLabel} highway driving and ${model.drive.bufferLabel} stops and traffic buffer.`}
            >
              <div
                className="tti-bar-seg tti-bar-seg--highway"
                style={{ width: `${model.drive.highwayWidthPct.toFixed(2)}%` }}
              />
              {model.drive.bufferMinutes > 0 ? (
                <div
                  className="tti-bar-seg tti-bar-seg--buffer"
                  style={{ width: `${model.drive.bufferWidthPct.toFixed(2)}%` }}
                />
              ) : null}
              {model.stayReferenceLinePct !== null ? (
                <span
                  className="tti-stay-ref-line"
                  style={{ left: `${model.stayReferenceLinePct.toFixed(2)}%` }}
                  title={model.stayReferenceLabel ?? undefined}
                />
              ) : null}
            </div>

            <div className="tti-bar-sub">
              <span>
                {model.drive.highwayLabel} highway + {model.drive.bufferLabel} stops/buffer
              </span>
              {model.drive.overnightNote ? (
                <span className="tti-overnight-note"> · {model.drive.overnightNote}</span>
              ) : null}
            </div>
          </div>

          {/* Fly Row or Calm Unpriced Panel */}
          {model.flyUnavailable || !model.fly ? (
            <div
              id="tti-fly-unpriced-panel"
              className="tti-unpriced-panel"
              role="status"
            >
              <div className="tti-unpriced-head">
                <span className="tti-mode-label">Fly ({model.tierLabel})</span>
                <span className="tti-unpriced-badge">Awaiting airfare</span>
              </div>
              <p className="tti-unpriced-text">{model.unpricedPanelMessage}</p>
              {model.unpricedPanelSubtext ? (
                <p className="tti-unpriced-sub">{model.unpricedPanelSubtext}</p>
              ) : null}
            </div>
          ) : (
            <div className="tti-bar-item">
              <div className="tti-bar-meta">
                <span className="tti-mode-label">Fly ({model.tierLabel})</span>
                <span className="tti-bar-stats">
                  <strong>{model.fly.durationLabel}</strong>
                  <span className="tti-stat-sep" aria-hidden="true">
                    {' '}
                    ·{' '}
                  </span>
                  <span>{model.fly.stayShareLabel}</span>
                </span>
              </div>

              <div
                className="tti-bar-track"
                role="img"
                aria-label={`Fly (${model.tierLabel}) ${model.viewModeLabel.toLowerCase()} door-to-door travel time: ${model.fly.durationLabel}, ${model.fly.stayShareLabel}.`}
              >
                <div
                  className="tti-bar-seg tti-bar-seg--fly"
                  style={{ width: `${model.fly.barWidthPct.toFixed(2)}%` }}
                />
                {model.stayReferenceLinePct !== null ? (
                  <span
                    className="tti-stay-ref-line"
                    style={{ left: `${model.stayReferenceLinePct.toFixed(2)}%` }}
                    title={model.stayReferenceLabel ?? undefined}
                  />
                ) : null}
              </div>

              <div className="tti-bar-sub">
                Door-to-door (airport buffer, flight, connections &amp; local transfer)
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Block 2: 8-Hour Road-Day Blocks (Unit Chart) */}
      <div className="tti-block" aria-label="8-Hour Travel Day Blocks">
        <div className="tti-block-head">
          <h3 className="tti-block-title">8-Hour Travel Day Equivalent</h3>
          <span className="tti-block-caption">Each block = 8 hrs of travel</span>
        </div>

        <div className="tti-tiles-stack">
          {/* Drive Tiles */}
          <div className="tti-tiles-row">
            <div className="tti-tiles-label">
              <span className="tti-mode-label">Drive</span>
              <span className="tti-tiles-count">{model.drive.roadDaysLabel}</span>
            </div>
            <div
              className="tti-tiles-strip"
              role="img"
              aria-label={`Drive takes ${model.drive.roadDaysLabel} (${model.drive.durationLabel} ${model.viewModeLabel.toLowerCase()})`}
            >
              {model.drive.roadDays.tiles.map((tile) => (
                <span
                  key={`drive-tile-${tile.index}`}
                  className={`tti-day-tile tti-day-tile--drive ${tile.isPartial ? 'is-partial' : ''}`}
                  aria-hidden="true"
                >
                  <span
                    className="tti-day-tile-fill tti-day-tile-fill--drive"
                    style={{ width: `${(tile.fillRatio * 100).toFixed(1)}%` }}
                  />
                  {!tile.isPartial ? <span className="tti-day-tile-text">8h</span> : null}
                </span>
              ))}
              {model.drive.roadDays.overflowTiles > 0 ? (
                <span className="tti-tile-overflow">
                  +{model.drive.roadDays.overflowTiles} more
                </span>
              ) : null}
            </div>
          </div>

          {/* Fly Tiles (omitted when airfare is unpriced) */}
          {!model.flyUnavailable && model.fly ? (
            <div className="tti-tiles-row">
              <div className="tti-tiles-label">
                <span className="tti-mode-label">Fly ({model.tierLabel})</span>
                <span className="tti-tiles-count">{model.fly.travelDaysLabel}</span>
              </div>
              <div
                className="tti-tiles-strip"
                role="img"
                aria-label={`Fly (${model.tierLabel}) takes ${model.fly.travelDaysLabel} (${model.fly.durationLabel} ${model.viewModeLabel.toLowerCase()})`}
              >
                {model.fly.travelDays.tiles.map((tile) => (
                  <span
                    key={`fly-tile-${tile.index}`}
                    className={`tti-day-tile tti-day-tile--fly ${tile.isPartial ? 'is-partial' : ''}`}
                    aria-hidden="true"
                  >
                    <span
                      className="tti-day-tile-fill tti-day-tile-fill--fly"
                      style={{ width: `${(tile.fillRatio * 100).toFixed(1)}%` }}
                    />
                    {!tile.isPartial ? <span className="tti-day-tile-text">8h</span> : null}
                  </span>
                ))}
                {model.fly.travelDays.overflowTiles > 0 ? (
                  <span className="tti-tile-overflow">
                    +{model.fly.travelDays.overflowTiles} more
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {model.roadDaysSavedCaption ? (
          <div className="tti-tiles-summary">{model.roadDaysSavedCaption}</div>
        ) : null}
      </div>

      {/* Block 3: Hourly Time-Value Benchmark Gauge (or Savings / Neutral Banner; omitted when unpriced) */}
      {model.gauge.kind === 'hourly_gauge' ? (
        <div
          id="tti-hourly-benchmark-gauge"
          className="tti-block tti-block--gauge"
          aria-label="Hourly Time-Value Benchmark Gauge"
        >
          <div className="tti-gauge-head">
            <div className="tti-gauge-title-group">
              <h3 className="tti-block-title">Cost per Hour Saved vs. U.S. DOT Benchmark</h3>
              <div className="tti-gauge-rate-line">
                <strong className="tti-gauge-rate-primary">
                  {model.gauge.primaryRateLabel}
                </strong>
                {model.gauge.combinedRateLabel ? (
                  <span className="tti-gauge-rate-combined">
                    ({model.gauge.combinedRateLabel})
                  </span>
                ) : null}
              </div>
            </div>
            <span
              className={`tti-benchmark-badge tti-benchmark-badge--${model.gauge.statusTier}`}
            >
              {model.gauge.statusLabel}
            </span>
          </div>

          <div
            className="tti-gauge-visual"
            role="img"
            aria-label={`Flying costs ${model.gauge.primaryRateLabel}${
              model.gauge.combinedRateLabel ? ` (${model.gauge.combinedRateLabel})` : ''
            }, compared to the 2026 U.S. DOT intercity benchmark of about $${model.gauge.benchmarkUsdPerHr} per hour per person.`}
          >
            {/* Track with 2 zones split at DOT ~$28/hr + dashed benchmark line + inline SVG pin */}
            <div className="tti-gauge-track">
              <div
                className="tti-gauge-zone tti-gauge-zone--below"
                style={{ width: `${model.gauge.benchmarkPct.toFixed(2)}%` }}
              />
              <div
                className="tti-gauge-zone tti-gauge-zone--above"
                style={{ width: `${(100 - model.gauge.benchmarkPct).toFixed(2)}%` }}
              />

              {/* 2026 U.S. DOT Benchmark Marker Line */}
              <span
                className="tti-gauge-dot-line"
                style={{ left: `${model.gauge.benchmarkPct.toFixed(2)}%` }}
                aria-hidden="true"
              />

              {/* Active Trip Rate Inline SVG Pin Marker */}
              <span
                className={`tti-gauge-marker tti-gauge-marker--${model.gauge.statusTier}`}
                style={{ left: `${model.gauge.markerPct.toFixed(2)}%` }}
                aria-hidden="true"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  focusable="false"
                >
                  <polygon
                    points="9,1 17,9 9,17 1,9"
                    fill="currentColor"
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                </svg>
              </span>
            </div>

            <div className="tti-gauge-scale-labels">
              <span>$0/hr</span>
              <span className="tti-gauge-dot-label">
                2026 U.S. DOT benchmark (~${model.gauge.benchmarkUsdPerHr}/hr per person)
              </span>
              <span>{formatUsd(model.gauge.gaugeMaxUsd, 0)}/hr</span>
            </div>
          </div>

          {model.gauge.gutCheckLine ? (
            <p id="tti-gauge-gut-check" className="tti-gut-check">
              {model.gauge.gutCheckLine}
            </p>
          ) : null}
        </div>
      ) : model.gauge.kind === 'fly_same_or_cheaper' ? (
        <div
          id="tti-fly-savings-banner"
          className="tti-banner tti-banner--savings"
          role="status"
        >
          <div className="tti-banner-title">{model.gauge.headline}</div>
          <p className="tti-banner-detail">{model.gauge.detail}</p>
        </div>
      ) : model.gauge.kind === 'drive_faster' ? (
        <div
          id="tti-drive-faster-banner"
          className="tti-banner tti-banner--neutral"
          role="status"
        >
          <div className="tti-banner-title">{model.gauge.headline}</div>
          <p className="tti-banner-detail">{model.gauge.detail}</p>
        </div>
      ) : null}
    </section>
  );
}
