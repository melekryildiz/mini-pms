export type OverviewState = 'critical' | 'warning' | 'normal' | 'unknown';

export type OverviewUnitType = 'SUBSTATION' | 'TRANSFORMER' | 'FEEDER';

export interface OverviewUnit {
  id: string;
  code: string;
  name: string;
  type: OverviewUnitType;
  state: OverviewState;
  expectedMeters: number;
  freshMeters: number;
  openAlarms: number;
  measurementIssue: boolean;
  inductive: boolean;
  capacitive: boolean;
  calculated: boolean;
  reactiveState: 'normal' | 'exceeded' | 'unknown' | 'unconfigured';
}

export interface OverviewLive {
  generatedAt: string;
  powerKw: number | null;
  powerAt: string | null;
  powerCovered: number;
  powerExpected: number;
  expectedMeters: number;
  freshMeters: number;
  staleMeters: number;
  missingMeters: number;
  inventory: Array<
    { type: OverviewUnitType; total: number } & Record<OverviewState, number>
  >;
  reactive: {
    at: string;
    total: number;
    normal: number;
    exceeded: number;
    unknown: number;
    unconfigured: number;
    inductive: number;
    capacitive: number;
  };
  risks: { total: number; measurement: number; unknown: number };
  matrix: { data: OverviewUnit[]; total: number };
  attention: OverviewUnit[];
  affectedMeters: Array<{
    id: string;
    serial: string;
    unitId: string;
    name: string;
    at: string | null;
  }>;
  stations: Array<{
    id: string;
    code: string;
    name: string;
    critical: number;
    warning: number;
    unknown: number;
  }>;
}

export interface OverviewHistory {
  energyKwh: number | null;
  previousEnergyKwh: number | null;
  changePercent: number | null;
  coveragePercent: number | null;
  resolution: 'INTERVAL' | 'HOUR' | 'DAY';
  points: Array<{
    start: string;
    powerKw: number | null;
    energyKwh: number | null;
    coveragePercent: number | null;
  }>;
}
