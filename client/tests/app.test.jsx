import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import stateCombined from '../../docs/fixtures/state.combined_zone.json';
import stateSeparate from '../../docs/fixtures/state.separate_zones.json';
import scenarios from '../../shared/scenarios.json';
import App from '../src/App.jsx';
import ConfidenceMeter from '../src/components/ConfidenceMeter.jsx';
import EvidenceTimeline from '../src/components/EvidenceTimeline.jsx';
import RiskBadge from '../src/components/RiskBadge.jsx';
import RiskDistributionChart from '../src/components/RiskDistributionChart.jsx';
import StatusChip from '../src/components/StatusChip.jsx';
import StepOutcomeCard from '../src/components/StepOutcomeCard.jsx';
import { parseRoute } from '../src/hooks/useRoute.js';
import { formatAgeFromAsOf, formatApiError } from '../src/utils/format.js';
import { getScenarioMeta } from '../src/utils/scenarioHints.js';
import SimulatorView from '../src/views/SimulatorView.jsx';

describe('Compound Risk Monitor client', () => {
  it('renders initial loading skeleton without crashing', () => {
    const html = renderToStaticMarkup(<App initialPath="/" initialState={null} />);
    expect(html).toContain('Compound Risk Monitor');
    expect(html).toContain('Loading overview');
  });

  it('renders header, synthetic badge, and No data yet on empty store', () => {
    const emptyState = {
      as_of: null,
      simulated: true,
      config: { window_minutes: 30 },
      zones: stateCombined.zones.map((z) => ({
        ...z,
        compound_active: false,
        risk_score: 0,
        risk_level: 'low',
        confidence_score: null,
        conditions: [],
        watch: [],
      })),
      alerts: [],
      recent_events: [],
      ingest: { accepted: 0, duplicate: 0, late: 0, invalid: 0 },
    };

    const html = renderToStaticMarkup(<App initialPath="/" initialState={emptyState} />);
    expect(html).toContain('Compound Risk Monitor');
    expect(html).toContain('SIMULATED DATA · SYNTHETIC EVENTS');
    expect(html).toContain('No data yet. Run a demo scenario to see compound risk detection.');
    expect(html).toContain('Pick 2 · Combined zone → Start Scenario → press Step three times');
    expect(html).toMatch(/<button[^>]*bg-sky-400[^>]*>Open Simulator<\/button>/);

    const activeHtml = renderToStaticMarkup(<App initialPath="/" initialState={stateCombined} />);
    expect(activeHtml).not.toContain(
      'No data yet. Run a demo scenario to see compound risk detection.'
    );
    expect(activeHtml).not.toContain(
      'Pick 2 · Combined zone → Start Scenario → press Step three times'
    );
    expect(activeHtml).not.toContain('Open Simulator');
  });

  it('renders isolated non-compound conditions and watch readings on Overview', () => {
    const withWatch = {
      ...stateSeparate,
      zones: stateSeparate.zones.map((z, idx) =>
        idx === 0
          ? {
              ...z,
              watch: [
                {
                  event_id: 'evt_watch01',
                  zone_id: 'ZONE_A',
                  machine_id: 'MCH_A02',
                  category: 'equipment',
                  signal_type: 'motor_current',
                  value: 28,
                  unit: 'A',
                  baseline_min: 10,
                  baseline_max: 30,
                  timestamp: '2026-12-10T09:04:00.000Z',
                  z_score: 3.9,
                  severity: 0,
                  reading_state: 'watch',
                },
              ],
            }
          : z
      ),
    };

    const html = renderToStaticMarkup(<App initialPath="/" initialState={withWatch} />);
    expect(html).toContain('Isolated (single category)');
    expect(html).toContain('not compound');
    expect(html).toContain('Watch (unscored)');
    expect(html).toContain('28 A');
    expect(html).toContain('2026-12-10 09:04:00 UTC');
  });

  it('distinguishes filled RiskBadge from outlined ConfidenceMeter', () => {
    const riskHtml = renderToStaticMarkup(<RiskBadge level="critical" score={100} />);
    const confHtml = renderToStaticMarkup(<ConfidenceMeter score={75} />);
    expect(riskHtml).toContain('bg-risk-critical-bg');
    expect(riskHtml).toContain('RISK CRITICAL');
    expect(confHtml).toContain('bg-transparent');
    expect(confHtml).toContain('Confidence');
    expect(confHtml).toContain('75%');
  });

  it('renders all evidence state chips and late chip', () => {
    const activeHtml = renderToStaticMarkup(<StatusChip variant="active" />);
    const resolvedHtml = renderToStaticMarkup(<StatusChip variant="resolved" />);
    const expiredHtml = renderToStaticMarkup(<StatusChip variant="expired" />);
    const supersededHtml = renderToStaticMarkup(<StatusChip variant="superseded" />);
    const lateHtml = renderToStaticMarkup(<StatusChip variant="late" />);

    expect(activeHtml).toContain('Active');
    expect(resolvedHtml).toContain('Resolved');
    expect(expiredHtml).toContain('Expired');
    expect(supersededHtml).toContain('replaced by newer reading');
    expect(lateHtml).toContain('Late');
  });

  it('renders simulator step outcomes for created, updated, and duplicate 409', () => {
    const createdHtml = renderToStaticMarkup(
      <StepOutcomeCard
        result={{
          step_index: 1,
          outcome: 'accepted',
          event: stateCombined.recent_events[1],
          zone_state: stateCombined.zones[0],
          alerts_changed: {
            type: 'created',
            alert_id: 'alt_3f9a1c2e',
            risk_score: 70,
            risk_level: 'high',
          },
        }}
        onNavigate={() => {}}
      />
    );
    const dupHtml = renderToStaticMarkup(
      <StepOutcomeCard
        result={{
          step_index: 3,
          outcome: 'duplicate',
          error: { code: 'DUPLICATE_EVENT', message: 'Duplicate event ignored' },
          event: null,
          zone_state: stateCombined.zones[0],
          alerts_changed: { type: 'none' },
        }}
        onNavigate={() => {}}
      />
    );

    expect(createdHtml).toContain('Incident created:');
    expect(createdHtml).toContain('alt_3f9a1c2e');
    expect(dupHtml).toContain('Duplicate ignored (HTTP 409)');
    expect(dupHtml).toContain('No alert created or updated');
  });

  it('renders EvidenceTimeline with zoomed axis, window marker, and Score Composition chart', () => {
    const timelineExtendedHtml = renderToStaticMarkup(
      <EvidenceTimeline
        evidence={[
          {
            event_id: 'evt_1',
            category: 'equipment',
            signal_type: 'vibration',
            state: 'active',
            is_late: false,
            timestamp: '2026-12-10T09:00:00.000Z',
          },
        ]}
        asOf="2026-12-10T09:03:00.000Z"
        windowMinutes={30}
      />
    );
    const timelineInsideHtml = renderToStaticMarkup(
      <EvidenceTimeline
        evidence={[
          {
            event_id: 'evt_1',
            category: 'equipment',
            signal_type: 'vibration',
            state: 'expired',
            is_late: false,
            timestamp: '2026-12-10T09:00:00.000Z',
          },
          {
            event_id: 'evt_2',
            category: 'environmental',
            signal_type: 'ambient_temperature',
            state: 'resolved',
            is_late: true,
            timestamp: '2026-12-10T09:08:00.000Z',
          },
        ]}
        asOf="2026-12-10T09:08:00.000Z"
        windowMinutes={5}
      />
    );
    const chartHtml = renderToStaticMarkup(
      <RiskDistributionChart zones={stateCombined.zones} />
    );

    expect(timelineExtendedHtml).toContain('Evidence Timeline');
    expect(timelineExtendedHtml).toContain('window extends 30 min back');
    expect(timelineInsideHtml).toContain('Window start (-5m)');
    expect(timelineInsideHtml).toContain('outside window');
    expect(timelineInsideHtml).toContain('Expired');
    expect(timelineInsideHtml).toContain('Late');

    // Event exactly on window boundary (asOf - 5m = 09:03:00Z) must align with marker left%
    const boundaryHtml = renderToStaticMarkup(
      <EvidenceTimeline
        evidence={[
          {
            event_id: 'evt_old',
            category: 'equipment',
            signal_type: 'vibration',
            state: 'expired',
            is_late: false,
            timestamp: '2026-12-10T09:00:00.000Z',
          },
          {
            event_id: 'evt_bound',
            category: 'environmental',
            signal_type: 'ambient_temperature',
            state: 'resolved',
            is_late: false,
            timestamp: '2026-12-10T09:03:00.000Z',
          },
        ]}
        asOf="2026-12-10T09:08:00.000Z"
        windowMinutes={5}
      />
    );
    const markerLeft = boundaryHtml.match(/data-testid="window-start-marker"[^>]*style="left:([^"]+)"/)?.[1];
    expect(markerLeft).toBeTruthy();
    expect(boundaryHtml).toContain(`style="left:${markerLeft}"`);

    expect(chartHtml).toContain('Score Composition by Zone');
    expect(getScenarioMeta('late_and_duplicate').stepHints).toHaveLength(4);
  });

  it('computes ages relative to as_of and parses routes and API errors', () => {
    expect(
      formatAgeFromAsOf('2026-12-10T09:00:00.000Z', '2026-12-10T09:03:00.000Z')
    ).toBe('3m ago');
    expect(parseRoute('/incidents/alt_3f9a1c2e')).toEqual({
      view: 'incidents',
      alertId: 'alt_3f9a1c2e',
      path: '/incidents/alt_3f9a1c2e',
    });
    expect(parseRoute('/simulator').view).toBe('simulator');
    expect(
      formatApiError({ code: 'VALIDATION_ERROR', message: 'Invalid signal_type' })
    ).toBe('Invalid signal_type');
  });

  it('highlights Start Scenario as primary with hint when selected scenario is not started', () => {
    const notStartedHtml = renderToStaticMarkup(
      <SimulatorView
        asOf={null}
        ingest={{ accepted: 0, duplicate: 0, late: 0, invalid: 0 }}
        onRefreshState={() => {}}
        onNavigate={() => {}}
        initialScenarios={scenarios}
      />
    );
    expect(notStartedHtml).toContain('Start Scenario');
    expect(notStartedHtml).toContain('bg-sky-400');
    expect(notStartedHtml).toContain(
      'Press Start Scenario to begin. This resets the shared demo data for everyone.'
    );
    expect(notStartedHtml).toMatch(/<button[^>]*disabled=""[^>]*>.*?Step<\/button>/);
    expect(notStartedHtml).toMatch(/<button[^>]*disabled=""[^>]*>.*?Auto-play<\/button>/);

    const otherStartedHtml = renderToStaticMarkup(
      <SimulatorView
        asOf="2026-12-10T09:00:00.000Z"
        ingest={{ accepted: 0, duplicate: 0, late: 0, invalid: 0 }}
        onRefreshState={() => {}}
        onNavigate={() => {}}
        initialScenarios={scenarios}
        initialSession={{
          scenario: scenarios[1].name,
          title: scenarios[1].title,
          description: scenarios[1].description,
          base_time: '2026-12-10T09:00:00.000Z',
          steps: scenarios[1].steps,
        }}
      />
    );
    expect(otherStartedHtml).toContain('Start Scenario');
    expect(otherStartedHtml).toContain('bg-sky-400');
    expect(otherStartedHtml).toContain(
      'Press Start Scenario to begin. This resets the shared demo data for everyone.'
    );
    expect(otherStartedHtml).toMatch(/<button[^>]*disabled=""[^>]*>.*?Step<\/button>/);
    expect(otherStartedHtml).toMatch(/<button[^>]*disabled=""[^>]*>.*?Auto-play<\/button>/);

    const startedHtml = renderToStaticMarkup(
      <SimulatorView
        asOf="2026-12-10T09:00:00.000Z"
        ingest={{ accepted: 0, duplicate: 0, late: 0, invalid: 0 }}
        onRefreshState={() => {}}
        onNavigate={() => {}}
        initialScenarios={scenarios}
        initialSession={{
          scenario: scenarios[0].name,
          title: scenarios[0].title,
          description: scenarios[0].description,
          base_time: '2026-12-10T09:00:00.000Z',
          steps: scenarios[0].steps,
        }}
      />
    );
    expect(startedHtml).toContain('Restart');
    expect(startedHtml).not.toContain(
      'Press Start Scenario to begin. This resets the shared demo data for everyone.'
    );
    expect(startedHtml).not.toContain('bg-sky-400');
    expect(startedHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>.*?Step<\/button>/);
    expect(startedHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>.*?Auto-play<\/button>/);
  });
});
