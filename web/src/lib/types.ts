export type InputStatus = "pending" | "processing" | "done" | "failed" | "cancelled";
export type InputSource = "app_text" | "app_voice" | "shortcut";
export type Meal = "breakfast" | "lunch" | "dinner" | "snack" | "other";
export type Bucket = "day" | "week" | "month" | "year";
export type Confidence = "high" | "medium" | "low";

export interface Input {
  id: string;
  raw_text: string;
  source: InputSource;
  status: InputStatus;
  local_date: string;
  local_time: string | null;
  logged_at: string;
  error: string | null;
}

// A log as it's made on the phone. The ID comes with it, so sending it again can't log it twice.
export interface NewInput {
  id: string;
  raw_text: string;
  source: InputSource;
  tz: string;
  local_date: string;
  // Null for a past day filled in later.
  local_time: string | null;
  logged_at: string;
}

export interface FoodEntry {
  id: string;
  input_id: string | null;
  name: string;
  diary_date: string;
  eaten_at: string | null;
  meal: Meal;
  quantity_text: string | null;
  grams: number | null;
  nutrients: Record<string, number | null>;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  source: string;
  confidence: Confidence;
  assumption: string | null;
  reasoning: string | null;
  // The plain USDA food that filled in vitamins and minerals the label didn't list.
  micros?: { name: string } | null;
  // Set when the entry came from a saved meal. A meal logged once shares one group_id, and
  // keeps the meal's name and servings as they were then.
  saved_meal_id?: string | null;
  group_id?: string | null;
  group_name?: string | null;
  group_servings?: number | null;
}

export type NutrientValues = Record<string, number | null>;

export interface SavedMealItem {
  id: string;
  name: string;
  grams: number;
  quantity_text: string | null;
  per_100g: NutrientValues;
  position: number;
  // How sure this food was when it was saved. Logging the meal carries both along.
  confidence: Confidence;
  assumption: string | null;
}

export interface SavedMeal {
  id: string;
  name: string;
  items: SavedMealItem[];
}

// A food that can go into a saved meal: one logged before, or one Morsel has looked up.
export interface FoodChoice {
  key: string;
  name: string;
  detail: string;
  food_id: string | null;
  micros_food_id: string | null;
  source: string;
  per_100g: NutrientValues;
  grams: number | null;
  quantity_text: string | null;
}

// A food in a meal being put together, with its amount set. The ID is made on the phone, so
// saving again after a dropped connection can't add it twice.
export interface MealFood {
  id: string;
  name: string;
  grams: number;
  quantity_text: string | null;
  per_100g: NutrientValues;
  food_id: string | null;
  micros_food_id: string | null;
  source: string;
  confidence: Confidence;
  assumption: string | null;
  // The diary entry it came from, when a logged meal is being saved.
  entry_id?: string;
}

export interface ExerciseEntry {
  id: string;
  name: string;
  duration_min: number | null;
  kcal_burned: number | null;
  assumption: string | null;
}

export interface Biometric {
  id: string;
  diary_date: string;
  metric: string;
  value: number;
  unit: string;
}

export interface Note {
  id: string;
  body: string;
}

export interface DayData {
  inputs: Input[];
  foods: FoodEntry[];
  exercise: ExerciseEntry[];
  biometrics: Biometric[];
  notes: Note[];
  // Averages use finished days: over, with at least 60% of the calorie target logged, unless you
  // said otherwise.
  finished: boolean;
}

export interface RangeRow {
  bucket: string;
  logged_days: number;
  finished_days: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  kcal_burned: number | null;
}

export interface NutrientRow {
  nutrient_id: number;
  name: string;
  unit: string;
  category: string;
  sort_order: number;
  avg_per_day: number | null;
  entries_with_data: number;
  entries_total: number;
  target_min: number | null;
  target_max: number | null;
}

export interface Contributor {
  food_name: string;
  amount: number;
  entries: number;
}

export interface LastRun {
  status: string;
  started_at: string;
  finished_at: string | null;
  inputs_done: number;
  inputs_failed: number;
  summary: string | null;
  error: string | null;
  session_url: string | null;
  // When it last did anything. Null means Claude never started.
  last_seen_at: string | null;
}

// "install" is an iPhone that hasn't added Morsel to its Home Screen.
export type PushState = "on" | "off" | "blocked" | "install" | "unsupported";

export interface StartResult {
  started: boolean;
  reason?: string;
}

export interface ImportedServing {
  food_name: string;
  amount: string | null;
  category: string | null;
}

export interface ShortcutSetup {
  token: string;
  url: string;
}

// The numbers behind a weekly review, worked out by the server (week.ts) and saved with it.
export interface WeekFacts {
  finished_days: number;
  days: { day: string; calories: number | null; counted: boolean }[];
  compared_with: { finished_days: number; days_left_out: number } | null;
  averages: { name: string; unit: string; average: number; target: number | null; usual: number | null }[];
}

export interface WeeklyReview {
  id: string;
  period_start: string;
  period_end: string;
  headline: string;
  points: string[];
  suggestion: string;
  facts: WeekFacts;
  created_at: string;
}

export interface Api {
  getUserEmail(): Promise<string | null>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  onAuthChange(callback: () => void): () => void;
  subscribe(callback: () => void): () => void;

  day(date: string): Promise<DayData>;
  addInput(input: NewInput): Promise<void>;
  // Logs from any day that failed or have waited 45 minutes.
  stuckInputs(): Promise<Input[]>;
  updateInputText(id: string, text: string): Promise<void>;
  cancelInput(id: string): Promise<void>;
  retryInput(id: string): Promise<void>;
  deleteEntry(entry: FoodEntry): Promise<void>;
  editEntryGrams(id: string, grams: number): Promise<void>;
  setDayFinished(date: string, finished: boolean): Promise<void>;
  importedServings(date: string): Promise<ImportedServing[]>;
  processNow(): Promise<StartResult>;

  rangeTotals(start: string, end: string, bucket: Bucket): Promise<RangeRow[]>;
  nutrientReport(start: string, end: string): Promise<NutrientRow[]>;
  nutrientContributors(id: number, start: string, end: string): Promise<Contributor[]>;
  weight(start: string, end: string): Promise<Biometric[]>;
  // The last run that read logs. A weekly review's run says nothing about them.
  lastRun(): Promise<LastRun | null>;
  // Newest first.
  weeklyReviews(): Promise<WeeklyReview[]>;
  createShortcutToken(): Promise<ShortcutSetup>;

  pushState(): Promise<PushState>;
  // Turns them on and sends one straight away, so you can see it works.
  turnOnPush(): Promise<void>;
  turnOffPush(): Promise<void>;
  keepPushOn(): Promise<void>;

  savedMeals(): Promise<SavedMeal[]>;
  // Diary entries as foods for a new meal.
  mealFoods(entryIds: string[]): Promise<MealFood[]>;
  // Entries the foods came from become one line in the diary, under the meal's name.
  createSavedMeal(meal: { id: string; name: string; foods: MealFood[] }): Promise<void>;
  renameSavedMeal(id: string, name: string): Promise<void>;
  deleteSavedMeal(id: string): Promise<void>;
  setMealItemGrams(id: string, grams: number): Promise<void>;
  removeMealItem(id: string): Promise<void>;
  addMealItem(meal: SavedMeal, food: FoodChoice, grams: number): Promise<void>;
  searchFoods(query: string): Promise<FoodChoice[]>;
  // Logs straight into the diary, without Claude. The database scales the amounts.
  logSavedMeal(id: string, date: string, slot: Meal, servings: number): Promise<void>;
  deleteEntryGroup(groupId: string): Promise<void>;
}
