from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "commercial-roofing-crm"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:5173"

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    outreach_engine_url: str = ""
    outreach_engine_api_key: str = ""

    app_url: str = "http://localhost:5173"

    # Stripe billing for RoofLeads Pro. Prices are found by lookup key, so
    # changing a price in Stripe needs no deploy.
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""
    stripe_monthly_lookup_key: str = "isntx_roofleads_pro_monthly"
    stripe_setup_lookup_key: str = "isntx_roofleads_pro_setup"
    # When true, the leads API answers 402 for users without an active
    # subscription. Off by default so the existing team keeps access.
    billing_required: bool = False

    @property
    def cors_origin_list(self) -> list[str]:
        # Browsers send Origin without a trailing slash, and CORSMiddleware
        # matches exactly, so a URL pasted as "https://x.up.railway.app/"
        # would silently block every request.
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def missing_supabase_settings(self) -> list[str]:
        required = {
            "SUPABASE_URL": self.supabase_url,
            "SUPABASE_ANON_KEY": self.supabase_anon_key,
            "SUPABASE_SERVICE_ROLE_KEY": self.supabase_service_role_key,
        }
        return [name for name, value in required.items() if not value]


settings = Settings()
