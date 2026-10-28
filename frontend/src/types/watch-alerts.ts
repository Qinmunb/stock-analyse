import type { AlertSignal } from "@/lib/alert-evaluate";

export interface AlertRuleDto {
  user_id: string;
  code: string;
  break_ma5: boolean;
  break_ma10: boolean;
  rise_pct: number | null;
  fall_pct: number | null;
  updated_at: number;
}

export interface AlertItem {
  code: string;
  name: string;
  quote_name: string;
  price: number | null;
  change_pct: number | null;
  quoted: boolean;
  kline_available: boolean;
  kline_error: string | null;
  rule: AlertRuleDto;
  triggers: AlertSignal[];
}

export interface AlertResponse {
  as_of: string;
  rules: AlertRuleDto[];
  items: AlertItem[];
  triggers: AlertItem[];
  default_rule: Omit<AlertRuleDto, "user_id" | "code" | "updated_at">;
  kline_budget: number;
  kline_skipped: number;
  error: string | null;
}
