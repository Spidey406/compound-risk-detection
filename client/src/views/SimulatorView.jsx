import { useCallback, useEffect, useMemo, useState } from 'react';
import { SIGNALS, ZONES } from '../../../shared/catalog.js';
import {
  fetchScenarios,
  ingestManualEvent,
  startSimulator,
  stepSimulator,
} from '../api/client.js';
import {
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  StepForwardIcon,
} from '../components/Icons.jsx';
import StepOutcomeCard from '../components/StepOutcomeCard.jsx';
import {
  formatApiError,
  formatReadingValue,
  formatSignalLabel,
  formatUtcTimeShort,
} from '../utils/format.js';
import { getScenarioMeta } from '../utils/scenarioHints.js';

const ZONE_IDS = Object.keys(ZONES);
const SIGNAL_IDS = Object.keys(SIGNALS);

export default function SimulatorView({
  asOf,
  ingest,
  onRefreshState,
  onNavigate,
  initialScenarios = null,
  initialSession = null,
}) {
  const [scenarios, setScenarios] = useState(() => initialScenarios || []);
  const [loadingScenarios, setLoadingScenarios] = useState(initialScenarios === null);
  const [selectedName, setSelectedName] = useState(() => initialScenarios?.[0]?.name || '');
  const [session, setSession] = useState(initialSession);
  const [nextIndex, setNextIndex] = useState(0);
  const [stepLogs, setStepLogs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [simError, setSimError] = useState(null);

  // Manual event injector state
  const [manualZone, setManualZone] = useState(ZONE_IDS[0]);
  const [manualMachine, setManualMachine] = useState(ZONES[ZONE_IDS[0]].machines[0]);
  const [manualSignal, setManualSignal] = useState(SIGNAL_IDS[0]);
  const [manualQuality, setManualQuality] = useState('good');
  const [manualValue, setManualValue] = useState('9.2');
  const [manualTimestamp, setManualTimestamp] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState(null);
  const [manualResult, setManualResult] = useState(null);

  useEffect(() => {
    if (initialScenarios !== null) return undefined;
    let cancelled = false;
    setLoadingScenarios(true);
    fetchScenarios()
      .then((list) => {
        if (!cancelled) {
          setScenarios(list);
          if (list.length > 0) setSelectedName(list[0].name);
          setLoadingScenarios(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSimError(formatApiError(err, 'Failed to load simulator scenarios.'));
          setLoadingScenarios(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialScenarios]);

  useEffect(() => {
    if (!manualTimestamp && asOf) {
      setManualTimestamp(asOf);
    }
  }, [asOf, manualTimestamp]);

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.name === selectedName) || null,
    [scenarios, selectedName]
  );

  const handleStart = useCallback(async () => {
    if (!selectedName) return;
    setAutoPlay(false);
    setBusy(true);
    setSimError(null);
    try {
      const started = await startSimulator(selectedName);
      setSession(started);
      setNextIndex(0);
      setStepLogs([]);
      await onRefreshState();
    } catch (err) {
      setSimError(formatApiError(err, 'Failed to start simulator scenario.'));
    } finally {
      setBusy(false);
    }
  }, [selectedName, onRefreshState]);

  const handleStep = useCallback(async () => {
    if (!session || nextIndex >= session.steps.length) {
      setAutoPlay(false);
      return;
    }
    setBusy(true);
    setSimError(null);
    try {
      const res = await stepSimulator(session.scenario, nextIndex);
      setStepLogs((prev) => [res, ...prev]);
      setNextIndex((i) => i + 1);
      if (nextIndex + 1 >= session.steps.length) {
        setAutoPlay(false);
      }
      await onRefreshState();
    } catch (err) {
      setAutoPlay(false);
      setSimError(formatApiError(err, 'Failed to execute simulator step.'));
    } finally {
      setBusy(false);
    }
  }, [session, nextIndex, onRefreshState]);

  useEffect(() => {
    if (!autoPlay || busy || !session || nextIndex >= session.steps.length) {
      return undefined;
    }
    const timer = setTimeout(() => {
      handleStep();
    }, 1500);
    return () => clearTimeout(timer);
  }, [autoPlay, busy, session, nextIndex, handleStep]);

  async function handleManualSubmit(e) {
    e.preventDefault();
    setManualBusy(true);
    setManualError(null);
    setManualResult(null);

    const parsedValue =
      manualQuality === 'missing'
        ? null
        : manualValue === ''
          ? NaN
          : Number(manualValue);

    const payload = {
      timestamp: manualTimestamp || asOf || new Date(0).toISOString(),
      zone_id: manualZone,
      machine_id: manualMachine,
      signal_type: manualSignal,
      value: parsedValue,
      data_quality: manualQuality,
      source: 'manual',
    };

    try {
      const result = await ingestManualEvent(payload);
      setManualResult(result);
      await onRefreshState();
    } catch (err) {
      setManualError(formatApiError(err, 'Failed to ingest manual event.'));
    } finally {
      setManualBusy(false);
    }
  }

  const isSelectedStarted = Boolean(session && session.scenario === selectedName);
  const showStartHint = Boolean(selectedName && !isSelectedStarted);
  const totalSteps = isSelectedStarted
    ? session.steps.length
    : activeScenario?.steps?.length || 0;
  const completedAll = isSelectedStarted && nextIndex >= session.steps.length;
  const queueSteps = isSelectedStarted ? session.steps : activeScenario?.steps || [];

  return (
    <div className="space-y-4">
      {/* Sticky top playback bar — always reachable without scrolling */}
      <div className="sticky top-0 z-20 rounded-lg border border-accent/40 bg-surface/95 backdrop-blur px-4 py-2.5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <span className="text-sm font-semibold text-text truncate">
              {activeScenario ? activeScenario.title : 'Simulator'}
            </span>
            <span className="rounded border border-border-strong bg-surface-2 px-2 py-0.5 font-mono tabular-nums text-xs text-accent">
              {isSelectedStarted ? `Step ${nextIndex} / ${totalSteps}` : `0 / ${totalSteps} steps`}
            </span>
            {ingest && (
              <div className="hidden sm:flex items-center gap-2 rounded border border-border bg-surface-2 px-2.5 py-0.5 text-xs font-mono tabular-nums">
                <span className="text-emerald-300">accepted {ingest.accepted}</span>
                <span className="text-amber-300">late {ingest.late}</span>
                <span className="text-sky-300">duplicate {ingest.duplicate}</span>
                <span className="text-rose-300">invalid {ingest.invalid}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !selectedName}
              onClick={handleStart}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                showStartHint
                  ? 'border-sky-300 bg-sky-400 text-slate-950 hover:bg-sky-300 shadow-sm shadow-sky-500/25'
                  : 'border-accent/60 bg-accent-bg text-sky-100 hover:bg-accent-bg/80'
              }`}
            >
              {isSelectedStarted ? (
                <RotateCcwIcon className="w-3.5 h-3.5" />
              ) : (
                <PlayIcon className="w-3.5 h-3.5" />
              )}
              {isSelectedStarted ? 'Restart' : 'Start Scenario'}
            </button>

            <button
              type="button"
              disabled={busy || !isSelectedStarted || completedAll}
              onClick={handleStep}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-3 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <StepForwardIcon className="w-3.5 h-3.5" />
              Step
            </button>

            <button
              type="button"
              disabled={!isSelectedStarted || completedAll}
              onClick={() => setAutoPlay((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-3 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {autoPlay ? (
                <>
                  <PauseIcon className="w-3.5 h-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <PlayIcon className="w-3.5 h-3.5" />
                  Auto-play
                </>
              )}
            </button>

            {showStartHint && (
              <span className="text-xs text-sky-200">
                Press Start Scenario to begin. This resets the shared demo data for everyone.
              </span>
            )}
          </div>
        </div>

        {simError && (
          <div
            role="alert"
            className="mt-2 rounded border border-risk-high-border bg-risk-high-bg/40 px-3 py-1.5 text-xs text-risk-high-text"
          >
            {simError}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 items-start">
        <div className="space-y-3">
          <section className="rounded-lg border border-border bg-surface p-3 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Scenarios
            </h2>

            {loadingScenarios ? (
              <div className="h-24 rounded bg-surface-2 animate-pulse" />
            ) : (
              <div className="space-y-1.5" role="radiogroup" aria-label="Simulator scenarios">
                {scenarios.map((sc) => {
                  const isSelected = sc.name === selectedName;
                  const meta = getScenarioMeta(sc.name);
                  return (
                    <button
                      key={sc.name}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setAutoPlay(false);
                        setSelectedName(sc.name);
                      }}
                      className={`w-full text-left rounded-md border px-2.5 py-2 space-y-1 transition-colors disabled:opacity-60 ${
                        isSelected
                          ? 'border-accent bg-accent-bg/30'
                          : 'border-border bg-surface-2/70 hover:bg-surface-3'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-text">
                          {sc.title}
                        </span>
                        <span className="font-mono text-[10px] text-muted shrink-0">
                          {sc.steps.length} steps
                        </span>
                      </div>
                      <div className="text-[11px] text-sky-200 truncate">
                        {meta.expectedOutcome}
                      </div>
                      {isSelected && (
                        <p className="text-[11px] text-muted leading-snug pt-0.5">
                          {sc.description}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {queueSteps.length > 0 && (
              <div className="pt-2 border-t border-border/70 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Step Queue
                </div>
                <ol className="space-y-1 max-h-64 overflow-y-auto pr-1">
                  {queueSteps.map((step, idx) => {
                    const isDone = isSelectedStarted && idx < nextIndex;
                    const isNext = isSelectedStarted && idx === nextIndex;
                    const signalMeta = SIGNALS[step.signal_type];
                    const stepHint = getScenarioMeta(selectedName).stepHints[idx];
                    return (
                      <li
                        key={idx}
                        className={`rounded border px-2.5 py-1.5 text-[11px] space-y-0.5 ${
                          isNext
                            ? 'border-accent/60 bg-accent-bg/30 text-text'
                            : isDone
                              ? 'border-border/50 bg-surface-2/40 text-muted'
                              : 'border-border bg-surface-2/70 text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 truncate">
                            <span className="font-mono font-semibold mr-1.5">#{idx}</span>
                            {typeof step.dup_of === 'number' ? (
                              <span className="text-sky-300">
                                Duplicate of step #{step.dup_of}
                              </span>
                            ) : (
                              <>
                                <span className="font-mono">{step.zone_id}</span> ·{' '}
                                <span>{formatSignalLabel(step.signal_type)}</span> ={' '}
                                <span className="font-mono tabular-nums">
                                  {formatReadingValue(step.value, signalMeta?.unit)}
                                </span>
                              </>
                            )}
                          </div>
                          {step.timestamp && (
                            <span className="font-mono tabular-nums shrink-0 text-[10px] text-muted">
                              {formatUtcTimeShort(step.timestamp)}
                            </span>
                          )}
                        </div>
                        {stepHint && (
                          <div className="text-[10px] text-muted leading-snug">
                            {stepHint}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </section>
        </div>

        <div className="space-y-4">
          <section className="space-y-3">
            <div className="rounded-lg border border-border bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-text">Step Effects & Alert Impact</h2>
                <p className="text-xs text-muted">
                  Shows outcome, zone posture, and created or updated incidents
                </p>
              </div>
              {session && (
                <span className="font-mono text-[11px] text-muted">
                  Base: {session.base_time}
                </span>
              )}
            </div>

            {stepLogs.length === 0 ? (
              <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-muted">
                {isSelectedStarted
                  ? 'Scenario started. Click Step or Auto-play in the top bar to emit events.'
                  : 'Select a scenario card and click Start Scenario in the top bar to begin.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {stepLogs.map((res, idx) => {
                  const hint = session
                    ? getScenarioMeta(session.scenario).stepHints[res.step_index]
                    : null;
                  return (
                    <StepOutcomeCard
                      key={`${res.step_index}-${idx}`}
                      result={res}
                      presenterHint={hint}
                      isLatest={idx === 0}
                      onNavigate={onNavigate}
                    />
                  );
                })}
              </div>
            )}
          </section>

          <details className="rounded-lg border border-border bg-surface">
            <summary className="cursor-pointer select-none px-4 py-3 text-xs font-semibold text-slate-200 hover:text-text">
              Advanced: inject your own event
            </summary>
            <div className="px-4 pb-4 pt-2 border-t border-border/70">
              <form onSubmit={handleManualSubmit} className="space-y-2.5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-muted">Zone</span>
                    <select
                      value={manualZone}
                      onChange={(e) => {
                        const nextZone = e.target.value;
                        setManualZone(nextZone);
                        setManualMachine(ZONES[nextZone].machines[0]);
                      }}
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text font-mono"
                    >
                      {ZONE_IDS.map((z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-muted">Machine</span>
                    <select
                      value={manualMachine}
                      onChange={(e) => setManualMachine(e.target.value)}
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text font-mono"
                    >
                      {ZONES[manualZone].machines.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-muted">Signal Type</span>
                    <select
                      value={manualSignal}
                      onChange={(e) => setManualSignal(e.target.value)}
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text"
                    >
                      {SIGNAL_IDS.map((sig) => (
                        <option key={sig} value={sig}>
                          {formatSignalLabel(sig)} ({SIGNALS[sig].unit})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-muted">Data Quality</span>
                    <select
                      value={manualQuality}
                      onChange={(e) => setManualQuality(e.target.value)}
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text"
                    >
                      <option value="good">good</option>
                      <option value="degraded">degraded</option>
                      <option value="missing">missing (null value)</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-muted">
                      Value ({SIGNALS[manualSignal]?.unit || ''})
                    </span>
                    <input
                      type="number"
                      step="any"
                      disabled={manualQuality === 'missing'}
                      value={manualQuality === 'missing' ? '' : manualValue}
                      onChange={(e) => setManualValue(e.target.value)}
                      placeholder={manualQuality === 'missing' ? 'null' : '0'}
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text font-mono tabular-nums disabled:opacity-50"
                    />
                  </label>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Timestamp (ISO UTC)</span>
                      {asOf && (
                        <button
                          type="button"
                          onClick={() => setManualTimestamp(asOf)}
                          className="text-[11px] text-accent hover:underline"
                        >
                          Use as_of
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={manualTimestamp}
                      onChange={(e) => setManualTimestamp(e.target.value)}
                      placeholder="2026-12-10T09:00:00.000Z"
                      className="w-full rounded border border-border-strong bg-surface-2 px-2 py-1.5 text-text font-mono text-[11px]"
                    />
                  </div>
                </div>

                {manualError && (
                  <div
                    role="alert"
                    className="rounded border border-risk-high-border bg-risk-high-bg/40 px-2.5 py-1.5 text-xs text-risk-high-text"
                  >
                    {manualError}
                  </div>
                )}

                {manualResult && (
                  <div className="rounded border border-emerald-500/50 bg-emerald-950/40 px-2.5 py-2 text-xs text-emerald-100">
                    Ingested <span className="font-mono">{manualResult.event.event_id}</span> ·
                    state: <strong>{manualResult.reading_state}</strong> · zone risk:{' '}
                    <strong className="font-mono tabular-nums">
                      {manualResult.zone_state.risk_score}
                    </strong>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={manualBusy}
                  className="rounded-md border border-border-strong bg-surface-2 hover:bg-surface-3 px-4 py-1.5 font-semibold text-text disabled:opacity-50"
                >
                  {manualBusy ? 'Sending...' : 'Ingest Event'}
                </button>
              </form>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
