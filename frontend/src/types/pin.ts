export type PinLength = 4 | 6;

export interface PinStatus {
  pin_enabled: boolean;
  pin_length: PinLength;
  pin_setup_required: boolean;
  is_locked: boolean;
  is_rate_locked: boolean;
  retry_after_seconds: number | null;
  attempts_remaining: number | null;
  pin_updated_at: string | null;
  pin_last_verified_at: string | null;
  pin_auto_lock_seconds: number;
  pin_require_for_sensitive_actions: boolean;
  last_activity_at: string | null;
}

export interface PinVerifyResult {
  ok: boolean;
  unlocked?: boolean;
  locked?: boolean;
  retry_after_seconds?: number | null;
  attempts_left?: number | null;
  message: string;
  networkError?: boolean;
}

export interface PinResetChallenge {
  message: string;
  reset_token?: string | null;
  expires_in_seconds: number;
  email_otp_sent: boolean;
}

export interface PinReauthTokenResponse {
  reauth_token: string;
  expires_in_seconds: number;
}
