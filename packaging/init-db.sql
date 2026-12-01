-- MannaTic PostgreSQL 16 Schema (migrated from Supabase)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS app_configurations (
    id TEXT PRIMARY KEY DEFAULT 'global',
    app_name TEXT,
    app_logo_url TEXT,
    resend_api_key TEXT,
    default_sender_email TEXT,
    gcs_project_id TEXT,
    gcs_client_email TEXT,
    gcs_private_key TEXT,
    gcs_bucket_name TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    name TEXT NOT NULL,
    creator_id TEXT,
    distributor_id TEXT,
    logo_url TEXT,
    address TEXT,
    city TEXT,
    referent_name TEXT,
    referent_phone TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    vat_number TEXT,
    tax_code TEXT,
    phone TEXT,
    unique_code TEXT,
    email TEXT,
    platform_url TEXT,
    theme TEXT DEFAULT 'default',
    font TEXT DEFAULT 'default',
    view_mode TEXT DEFAULT 'grid',
    resend_api_key TEXT,
    sender_email TEXT,
    company_scratchpad TEXT,
    cron_job_recipients JSONB,
    whatsapp_access_token TEXT,
    whatsapp_phone_number_id TEXT,
    whatsapp_template_name TEXT,
    whatsapp_admin_phone TEXT
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Client',
    avatar_url TEXT DEFAULT '',
    company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
    address TEXT,
    phone TEXT,
    website TEXT,
    password TEXT,
    allowed_sectors JSONB,
    simplified_dashboard BOOLEAN DEFAULT false,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    client_notes TEXT,
    dashboard_layout JSONB,
    push_subscriptions JSONB,
    scratchpad TEXT,
    logo_url TEXT,
    vat_number TEXT,
    tax_code TEXT,
    unique_code TEXT,
    distributor_id TEXT,
    whatsapp_access_token TEXT,
    whatsapp_phone_number_id TEXT,
    whatsapp_template_name TEXT,
    whatsapp_admin_phone TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS interventions (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    title TEXT NOT NULL,
    client_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'standard',
    description TEXT,
    priority TEXT NOT NULL DEFAULT 'Media',
    sla TEXT DEFAULT '24h',
    status TEXT NOT NULL DEFAULT 'Nuovo',
    assigned_operator_ids JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT now(),
    due_date TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    time_spent NUMERIC,
    materials_used TEXT,
    cost NUMERIC,
    photos JSONB DEFAULT '[]'::jsonb,
    client_signature TEXT,
    updates JSONB DEFAULT '[]'::jsonb,
    attachments JSONB DEFAULT '[]'::jsonb,
    work_logs JSONB DEFAULT '[]'::jsonb,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    is_maintenance BOOLEAN DEFAULT false,
    is_featured BOOLEAN DEFAULT false,
    featured_order INTEGER DEFAULT 0,
    recurrence_months INTEGER DEFAULT 0,
    checklist JSONB DEFAULT '[]'::jsonb,
    next_due_date TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    title TEXT NOT NULL,
    client_id TEXT NOT NULL,
    address TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    date TIMESTAMPTZ,
    assigned_operator_id TEXT,
    notes TEXT,
    status TEXT DEFAULT 'Pianificato',
    created_at TIMESTAMPTZ DEFAULT now(),
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    user_id TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    read BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now(),
    related_intervention_id TEXT,
    type TEXT DEFAULT 'generic'
);

CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    client_id TEXT NOT NULL,
    client_name TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    status TEXT DEFAULT 'Aperto',
    messages JSONB DEFAULT '[]'::jsonb,
    ticket_type TEXT DEFAULT 'client_support'
);

CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    title TEXT NOT NULL,
    client_id TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    assigned_operator_id TEXT,
    status TEXT DEFAULT 'Nuovo',
    notes TEXT,
    attachments JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS distributor_quotes (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    distributor_id TEXT NOT NULL,
    distributor_name TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    gcs_path TEXT NOT NULL,
    riferimento TEXT,
    scadenza DATE,
    description TEXT,
    text_content TEXT,
    uploaded_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    user_id TEXT NOT NULL,
    token TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    company_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS autologin_tokens (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    user_id TEXT NOT NULL,
    token TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    company_id TEXT NOT NULL
);

-- Indexes for fast queries
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_company_id ON users (company_id);
CREATE INDEX IF NOT EXISTS idx_interventions_company_id ON interventions (company_id);
CREATE INDEX IF NOT EXISTS idx_interventions_is_maintenance ON interventions (is_maintenance);
CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications (user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_company_id ON notifications (company_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_company_id ON support_tickets (company_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_client_id ON support_tickets (client_id);
CREATE INDEX IF NOT EXISTS idx_appointments_company_id ON appointments (company_id);
CREATE INDEX IF NOT EXISTS idx_surveys_company_id ON surveys (company_id);
CREATE INDEX IF NOT EXISTS idx_distributor_quotes_company_id ON distributor_quotes (company_id);
CREATE INDEX IF NOT EXISTS idx_distributor_quotes_distributor_id ON distributor_quotes (distributor_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens (token);
CREATE INDEX IF NOT EXISTS idx_autologin_tokens_token ON autologin_tokens (token);
