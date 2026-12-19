import RecentEventsTable from '../components/RecentEventsTable.jsx';
import RiskBadge from '../components/RiskBadge.jsx';
import RiskDistributionChart from '../components/RiskDistributionChart.jsx';
import StatusChip from '../components/StatusChip.jsx';
import ZoneCard from '../components/ZoneCard.jsx';

export default function OverviewView({ state, loading, onNavigate }) {
  if (loading && !state) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading overview">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-20 rounded-lg border border-border bg-surface animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-72 rounded-lg border border-border bg-surface animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  const zones = state?.zones || [];
  const alerts = state?.alerts || [];
  const openAlerts = alerts.filter((a) => a.status !== 'closed');
  const compoundZones = zones.filter((z) => z.compound_active).length;
  const isolatedZones = zones.filter(
    (z) => !z.compound_active && (z.conditions?.length || 0) > 0
  ).length;
  const ingest = state?.ingest || { accepted: 0, duplicate: 0, late: 0, invalid: 0 };
  const isEmptyStore = state && state.as_of === null;

  return (
    <div className="space-y-5">
      {isEmptyStore && (
        <section
          aria-label="Empty state guidance"
          className="rounded-lg border border-accent/40 bg-surface p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm"
        >
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-text">
              No data yet. Run a demo scenario to see compound risk detection.
            </h2>
            <p className="text-xs text-sky-200">
              Pick 2 · Combined zone → Start Scenario → press Step three times
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/simulator')}
            className="inline-flex items-center rounded-md border border-sky-300 bg-sky-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-300 shadow-sm shadow-sky-500/25 transition-colors shrink-0"
          >
            Open Simulator
          </button>
        </section>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-border bg-surface p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-muted font-semibold">
            Open Incidents
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-text">
              {openAlerts.length}
            </span>
            {openAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate(`/incidents/${openAlerts[0].alert_id}`)}
                className="text-xs text-accent hover:underline"
              >
                View top alert
              </button>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-muted font-semibold">
            Zone Posture
          </div>
          <div className="mt-1 text-xs text-slate-200 space-y-0.5">
            <div>
              <span className="font-mono tabular-nums font-semibold text-text">
                {compoundZones}
              </span>{' '}
              compound ·{' '}
              <span className="font-mono tabular-nums font-semibold text-text">
                {isolatedZones}
              </span>{' '}
              isolated
            </div>
            <div className="text-[11px] text-muted">
              Zones are scored independently
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-muted font-semibold">
            Ingest Log
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
            <span className="text-emerald-300">{ingest.accepted} ok</span>
            <span className="text-amber-300">{ingest.late} late</span>
            <span className="text-sky-300">{ingest.duplicate} dup</span>
            <span className="text-rose-300">{ingest.invalid} inv</span>
          </div>
        </div>
      </div>

      {openAlerts.length > 0 && (
        <section className="rounded-lg border border-border bg-surface p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Active & Open Incidents
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('/incidents')}
              className="text-xs text-accent hover:underline"
            >
              All incidents ({alerts.length})
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {openAlerts.map((alert) => (
              <button
                key={alert.alert_id}
                type="button"
                onClick={() => onNavigate(`/incidents/${alert.alert_id}`)}
                className="text-left rounded-md border border-border-strong bg-surface-2 hover:bg-surface-3 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-accent">
                      {alert.alert_id}
                    </span>
                    <span className="font-mono text-xs text-text">{alert.zone_id}</span>
                    <StatusChip variant={alert.status === 'active' ? 'alert_active' : alert.status} />
                  </div>
                  <div className="text-[11px] text-muted">
                    {alert.compound_active
                      ? `Compound (${alert.categories.join(' + ')})`
                      : 'No longer compound — awaiting supervisor closure'}
                  </div>
                </div>
                <RiskBadge level={alert.risk_level} score={alert.risk_score} compact />
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {zones.map((zone) => {
          const openAlert = openAlerts.find((a) => a.zone_id === zone.zone_id) || null;
          return (
            <ZoneCard
              key={zone.zone_id}
              zone={zone}
              asOf={state?.as_of}
              openAlert={openAlert}
              onNavigate={onNavigate}
            />
          );
        })}
      </div>

      <RiskDistributionChart zones={zones} />

      <RecentEventsTable events={state?.recent_events || []} asOf={state?.as_of} />
    </div>
  );
}
