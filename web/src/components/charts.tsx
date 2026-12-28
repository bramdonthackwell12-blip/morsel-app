import type { ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Rectangle,
  type RectangleProps,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { num } from "../lib/format";

const TICK = { fontSize: 11, fill: "var(--color-muted)" };
const HEIGHT = 200;

export interface Point {
  key: string;
  label: string;
  title: string;
  [value: string]: string | number | null;
}

interface TooltipProps {
  active?: boolean;
  payload?: { name: string; value: number | null; color?: string; payload: Point }[];
}

function ChartTooltip({ active, payload, unit }: TooltipProps & { unit: string }) {
  if (!active || !payload?.length) return null;
  const known = payload.filter((item) => item.value != null);
  return (
    <div className="rounded-xl bg-note px-3 py-2 text-xs text-white shadow-lg">
      <div className="mb-1 font-semibold">{payload[0].payload.title}</div>
      {known.length === 0 && <div>Nothing logged</div>}
      {payload[0].payload.status && <div className="mb-1">{payload[0].payload.status}</div>}
      {known.map((item) => (
        <div key={item.name} className="numeric flex items-center justify-between gap-3">
          <span>{item.name}</span>
          <span className="font-medium">{num(item.value, 1)} {unit}</span>
        </div>
      ))}
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: "100%", height: HEIGHT }}>
      <ResponsiveContainer width="100%" height="100%">
        {children as React.ReactElement}
      </ResponsiveContainer>
    </div>
  );
}

const grid = <CartesianGrid vertical={false} stroke="var(--color-line)" strokeWidth={1} />;

function xAxis() {
  return (
    <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
  );
}

function yAxis() {
  return <YAxis tick={TICK} tickLine={false} axisLine={false} width={40} />;
}

// A bar with no finished day behind it is drawn lighter, with its outline, because it's a
// day still being logged or one with something missing.
type BarShape = RectangleProps & { payload?: Point };

const calorieBar = ({ payload, ...bar }: BarShape) =>
  payload?.unfinished
    ? <Rectangle {...bar} fillOpacity={0.25} stroke="var(--color-calories)" strokeWidth={1} />
    : <Rectangle {...bar} />;

const macroBar = ({ payload, ...bar }: BarShape) => <Rectangle {...bar} fillOpacity={payload?.unfinished ? 0.4 : 1} />;

export function CaloriesChart({ data, target }: { data: Point[]; target: number | null }) {
  return (
    <Frame>
      <BarChart aria-label="Calories chart" data={data} margin={{ top: 12, right: 4, bottom: 0, left: 0 }} barCategoryGap="24%">
        {grid}
        {xAxis()}
        {yAxis()}
        <Tooltip filterNull={false} cursor={{ fill: "var(--color-surface-2)" }} content={<ChartTooltip unit="kcal" />} />
        <Bar dataKey="kcal" name="Calories" fill="var(--color-calories)" radius={[4, 4, 0, 0]} maxBarSize={28} shape={calorieBar} isAnimationActive={false} />
        {target && (
          <ReferenceLine
            y={target}
            ifOverflow="extendDomain"
            stroke="var(--color-ink)"
            strokeDasharray="4 4"
            strokeWidth={1}
          />
        )}
      </BarChart>
    </Frame>
  );
}

export const MACROS = [
  { key: "protein_g", name: "Protein", color: "var(--color-protein)" },
  { key: "carbs_g", name: "Carbs", color: "var(--color-carbs)" },
  { key: "fat_g", name: "Fat", color: "var(--color-fat)" },
] as const;

export function MacrosChart({ data }: { data: Point[] }) {
  return (
    <Frame>
      <BarChart aria-label="Macros chart" data={data} margin={{ top: 12, right: 4, bottom: 0, left: 0 }} barCategoryGap="24%">
        {grid}
        {xAxis()}
        {yAxis()}
        <Tooltip filterNull={false} cursor={{ fill: "var(--color-surface-2)" }} content={<ChartTooltip unit="g" />} />
        {MACROS.map((macro, index) => (
          <Bar
            key={macro.key}
            dataKey={macro.key}
            name={macro.name}
            stackId="macros"
            fill={macro.color}
            stroke="var(--color-surface)"
            strokeWidth={2}
            maxBarSize={28}
            radius={index === MACROS.length - 1 ? [4, 4, 0, 0] : 0}
            shape={macroBar}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </Frame>
  );
}

export function WeightChart({ data, unit }: { data: Point[]; unit: string }) {
  return (
    <Frame>
      <LineChart aria-label="Weight chart" data={data} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
        {grid}
        {xAxis()}
        <YAxis tick={TICK} tickLine={false} axisLine={false} width={40} domain={[(min: number) => Math.floor(min) - 1, (max: number) => Math.ceil(max) + 1]} allowDecimals={false} />
        <Tooltip cursor={{ stroke: "var(--color-line)" }} content={<ChartTooltip unit={unit} />} />
        <Line
          dataKey="value"
          name="Weight"
          type="monotone"
          stroke="var(--color-calories)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 5, stroke: "var(--color-surface)", strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </LineChart>
    </Frame>
  );
}
