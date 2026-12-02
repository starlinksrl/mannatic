'use server';

import {
  User, Client, Intervention, ScheduledMaintenance, Notification, UserRole,
  InterventionPriority, InterventionStatus, Company, Appointment, AppointmentStatus,
  PasswordResetToken, AllowedSector, InterventionUpdate, AppConfiguration, Attachment,
  InterventionType, WorkLog, AutologinToken, SupportTicket, SupportMessage,
  SupportTicketStatus, DistributorQuote
} from './types';

export type {
  User, Client, Intervention, ScheduledMaintenance, Notification, UserRole,
  InterventionPriority, InterventionStatus, Company, Appointment, AppointmentStatus,
  PasswordResetToken, AllowedSector, InterventionUpdate, AppConfiguration, Attachment,
  InterventionType, WorkLog, AutologinToken, SupportTicket, SupportMessage,
  SupportTicketStatus, DistributorQuote
};

import { dbQuery, dbQueryAll, dbQueryOne, dbInsert, dbUpdateById } from './db';
import { mapKeysToCamel, mapKeysToSnake } from './case-mapper';
import { triggerNewInterventionNotification, triggerSupportTicketNotification, triggerAssignedInterventionNotification } from '@/app/actions';
import { generateShortId, resolvePlatformBaseUrl } from './utils';
import { v4 as uuidv4 } from 'uuid';
import { uploadFileToSupabase } from './supabase-storage';

const ALLOWED_TABLES = new Set([
  'app_configurations', 'companies', 'users', 'interventions', 'appointments',
  'notifications', 'support_tickets', 'surveys', 'distributor_quotes',
  'password_reset_tokens', 'autologin_tokens'
]);

const COMPANY_JSONB_COLS = ['cron_job_recipients'];
const USER_JSONB_COLS = ['allowed_sectors', 'dashboard_layout', 'push_subscriptions'];
const INTERVENTION_JSONB_COLS = ['assigned_operator_ids', 'photos', 'updates', 'attachments', 'work_logs', 'checklist'];
const SURVEY_JSONB_COLS = ['attachments'];
const TICKET_JSONB_COLS = ['messages'];

function mapInterventionFromDb<T = Intervention>(raw: any): T {
  const item = mapKeysToCamel<any>(raw);
  if (item.cost !== null && item.cost !== undefined) {
    const n = Number(item.cost);
    item.cost = Number.isNaN(n) ? null : n;
  }
  if (item.timeSpent !== null && item.timeSpent !== undefined) {
    const n = Number(item.timeSpent);
    item.timeSpent = Number.isNaN(n) ? null : n;
  }
  if (!Array.isArray(item.assignedOperatorIds)) item.assignedOperatorIds = [];
  return item as T;
}

function mapUserFromDb(raw: any): User {
  const u = mapKeysToCamel<User>(raw);
  return {
    ...u,
    isSubscribed: Boolean((u as any).isSubscribed ?? u.dashboardLayout?.isSubscribed ?? false),
  };
}

// --- APP CONFIGURATION ---

export async function getAppConfiguration(): Promise<AppConfiguration | null> {
  try {
    const row = await dbQueryOne('SELECT * FROM app_configurations WHERE id = $1', ['global']);
    if (!row) return null;
    return mapKeysToCamel<AppConfiguration>(row);
  } catch (error) {
    console.error('Error fetching app configuration:', error);
    return null;
  }
}

export async function updateAppConfiguration(config: Partial<Omit<AppConfiguration, 'id'>>): Promise<AppConfiguration | null> {
  try {
    const configToSave: Partial<AppConfiguration> = { ...config };

    if (!config.gcsPrivateKey || config.gcsPrivateKey.trim() === '' || config.gcsPrivateKey === '••••••••') {
      delete configToSave.gcsPrivateKey;
    }
    if (!config.resendApiKey || config.resendApiKey.trim() === '' || config.resendApiKey === '••••••••') {
      delete configToSave.resendApiKey;
    }

    const snakeData = mapKeysToSnake(configToSave);
    snakeData.id = 'global';
    snakeData.updated_at = new Date().toISOString();

    const keys = Object.keys(snakeData).filter((k) => snakeData[k] !== undefined);
    const cols = keys.map((k) => `"${k}"`).join(', ');
    const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
    const updateCols = keys.filter((k) => k !== 'id').map((k) => `"${k}" = EXCLUDED."${k}"`).join(', ');
    const values = keys.map((k) => snakeData[k]);

    const sql = `INSERT INTO app_configurations (${cols}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updateCols} RETURNING *`;
    const row = await dbQueryOne(sql, values);
    if (!row) return null;
    return mapKeysToCamel<AppConfiguration>(row);
  } catch (error) {
    console.error('Error updating app configuration:', error);
    return null;
  }
}

// --- GENERIC DOCUMENT MANAGEMENT ---

export async function updateDocument(tableName: string, docId: string, data: Partial<any>): Promise<void> {
  if (!ALLOWED_TABLES.has(tableName)) {
    throw new Error(`Invalid table name: ${tableName}`);
  }
  try {
    const snakeData = mapKeysToSnake(data);
    delete snakeData.id;
    await dbUpdateById(tableName, docId, snakeData);
  } catch (error) {
    console.error(`Error updating document in ${tableName}:`, error);
    throw new Error(`Failed to update document in ${tableName}.`);
  }
}

// --- COMPANY MANAGEMENT ---

export async function getCompanies(creatorId?: string, fetchAll: boolean = false): Promise<Company[]> {
  try {
    if (!fetchAll && !creatorId) return [];
    const rows = fetchAll
      ? await dbQueryAll('SELECT * FROM companies')
      : await dbQueryAll('SELECT * FROM companies WHERE creator_id = $1', [creatorId]);
    return rows.map((item) => mapKeysToCamel<Company>(item));
  } catch (error) {
    console.error('Error fetching companies:', error);
    return [];
  }
}

export async function getCompaniesByDistributorId(distributorId: string): Promise<Company[]> {
  if (!distributorId) return [];
  try {
    const rows = await dbQueryAll('SELECT * FROM companies WHERE distributor_id = $1', [distributorId]);
    return rows.map((item) => mapKeysToCamel<Company>(item));
  } catch (error) {
    console.error('Error fetching companies by distributorId:', error);
    return [];
  }
}

export async function getCompanyById(companyId: string): Promise<Company | null> {
  if (!companyId) return null;
  try {
    const row = await dbQueryOne('SELECT * FROM companies WHERE id = $1', [companyId]);
    if (!row) return null;
    return mapKeysToCamel<Company>(row);
  } catch (error) {
    console.error('Error fetching company by ID:', error);
    return null;
  }
}

export async function getCompanyByUserId(userId: string): Promise<Company | null> {
  const user = await getUserById(userId);
  if (!user || user.role === 'Creator' || !user.companyId) return null;
  return getCompanyById(user.companyId);
}

export async function addCompany(
  companyData: Partial<Company> & { adminName: string; email: string; password?: string; creatorId?: string | null }
): Promise<{ company: Company; adminUser: User }> {
  const existingUser = await getUserByEmail(companyData.email!);
  if (existingUser) {
    throw new Error('Un utente con questa email esiste già.');
  }

  try {
    const appConfig = await getAppConfiguration();

    const companyPayload: Company = {
      id: (companyData as any).id || uuidv4(),
      name: companyData.name!,
      creatorId: companyData.creatorId || undefined,
      distributorId: companyData.distributorId || undefined,
      address: companyData.address || '',
      city: companyData.city || '',
      referentName: companyData.referentName || '',
      referentPhone: companyData.referentPhone || '',
      createdAt: new Date().toISOString(),
      logoUrl: companyData.logoUrl || '',
      vatNumber: companyData.vatNumber || '',
      taxCode: companyData.taxCode || '',
      phone: companyData.phone || '',
      uniqueCode: companyData.uniqueCode || '',
      email: companyData.email || '',
      platformUrl: resolvePlatformBaseUrl(companyData.platformUrl),
      resendApiKey: appConfig?.resendApiKey || undefined,
      senderEmail: appConfig?.defaultSenderEmail || undefined,
    };

    const snakeData = mapKeysToSnake(companyPayload);
    const inserted = await dbInsert('companies', snakeData, COMPANY_JSONB_COLS);
    const company = mapKeysToCamel<Company>(inserted);

    const adminUser = await addUser({
      name: companyData.adminName,
      email: companyData.email!,
      password: companyData.password!,
      role: 'Admin',
      companyId: company.id,
    });

    return { company, adminUser };
  } catch (error) {
    console.error('Error adding company:', error);
    if (error instanceof Error) throw error;
    throw new Error('Failed to add company.');
  }
}

export async function updateCompany(id: string, updatedData: Partial<Company>): Promise<Company | null> {
  try {
    const dataToSave = { ...updatedData };
    if (dataToSave.resendApiKey === '') delete dataToSave.resendApiKey;
    if (dataToSave.whatsappAccessToken === '') delete dataToSave.whatsappAccessToken;

    const snakeData = mapKeysToSnake(dataToSave);
    delete snakeData.id;

    const updated = await dbUpdateById('companies', id, snakeData, COMPANY_JSONB_COLS);
    if (!updated) return null;
    return mapKeysToCamel<Company>(updated);
  } catch (error) {
    console.error('Error updating company:', error);
    return null;
  }
}

export async function deleteCompanyAndSubcollections(companyId: string): Promise<void> {
  try {
    await dbQuery('DELETE FROM users WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM interventions WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM notifications WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM appointments WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM password_reset_tokens WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM autologin_tokens WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM support_tickets WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM distributor_quotes WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM surveys WHERE company_id = $1', [companyId]);
    await dbQuery('DELETE FROM companies WHERE id = $1', [companyId]);
  } catch (error) {
    console.error('Error deleting company and subcollections:', error);
    throw new Error('Failed to delete company.');
  }
}

// --- USER MANAGEMENT ---

export async function getUsers(companyId?: string): Promise<User[]> {
  try {
    const rows = companyId
      ? await dbQueryAll('SELECT * FROM users WHERE company_id = $1', [companyId])
      : await dbQueryAll('SELECT * FROM users');
    return rows.map((u) => mapUserFromDb(u));
  } catch (error) {
    console.error('Error fetching users:', error);
    return [];
  }
}

export async function getClientCountByCompanyId(companyId: string): Promise<number> {
  if (!companyId) return 0;
  try {
    const row = await dbQueryOne<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE company_id = $1 AND role = 'Client'",
      [companyId]
    );
    return Number(row?.count || 0);
  } catch (error) {
    console.error('Error counting clients:', error);
    return 0;
  }
}

export async function getAllUsers(): Promise<User[]> {
  try {
    const rows = await dbQueryAll('SELECT * FROM users');
    return rows.map((u) => mapUserFromDb(u));
  } catch (error) {
    console.error('Error fetching users:', error);
    return [];
  }
}

export async function getUserByEmail(email: string): Promise<User | null> {
  if (!email) return null;
  try {
    const cleanEmail = email.trim().toLowerCase();
    const row = await dbQueryOne('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]);
    if (!row) return null;
    return mapUserFromDb(row);
  } catch (error) {
    console.error('Error fetching user by email:', error);
    return null;
  }
}

export async function getUserById(id: string): Promise<User | null> {
  if (!id) return null;
  try {
    const row = await dbQueryOne('SELECT * FROM users WHERE id = $1', [id]);
    if (!row) return null;
    return mapUserFromDb(row);
  } catch (error) {
    console.error('Error fetching user by ID:', error);
    return null;
  }
}

export async function addUser(userData: Partial<Omit<User, 'avatarUrl'>>): Promise<User> {
  if (userData.companyId && userData.name) {
    const companyUsers = await getUsers(userData.companyId);
    const existingByName = companyUsers.find(
      (u) => u.name.trim().toLowerCase() === userData.name!.trim().toLowerCase()
    );
    if (existingByName) {
      return existingByName;
    }
  }

  if (!userData.email) {
    const cleanSlug = (userData.name || 'user').toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
    userData.email = `cliente_${cleanSlug}_${Date.now()}@placeholder.local`;
  }

  const existingUser = await getUserByEmail(userData.email);
  if (existingUser) {
    throw new Error('Un utente con questa email esiste già.');
  }

  const id = userData.id || uuidv4();
  const mergedDashboardLayout = {
    ...(userData.dashboardLayout || {}),
    ...(userData.isSubscribed !== undefined ? { isSubscribed: Boolean(userData.isSubscribed) } : {}),
  };
  const userPayload: User = {
    id,
    name: userData.name || '',
    email: userData.email.trim().toLowerCase(),
    role: userData.role || 'Client',
    avatarUrl: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(userData.name || 'User')}`,
    companyId: userData.companyId || '',
    address: userData.address || null,
    phone: userData.phone || null,
    website: userData.website || '',
    password: userData.password || '',
    allowedSectors: userData.allowedSectors || [],
    simplifiedDashboard: userData.simplifiedDashboard || false,
    latitude: userData.latitude || null,
    longitude: userData.longitude || null,
    clientNotes: userData.clientNotes || '',
    dashboardLayout: mergedDashboardLayout,
    pushSubscriptions: userData.pushSubscriptions || [],
    scratchpad: userData.scratchpad || '',
    logoUrl: userData.logoUrl || '',
    vatNumber: userData.vatNumber || '',
    taxCode: userData.taxCode || '',
    uniqueCode: userData.uniqueCode || '',
    distributorId: userData.distributorId || undefined,
    whatsappAccessToken: userData.whatsappAccessToken || undefined,
    whatsappPhoneNumberId: userData.whatsappPhoneNumberId || undefined,
    whatsappTemplateName: userData.whatsappTemplateName || undefined,
    whatsappAdminPhone: userData.whatsappAdminPhone || undefined,
  };

  const snakeData = mapKeysToSnake(userPayload);
  delete snakeData.is_subscribed;
  if (!snakeData.company_id) snakeData.company_id = null;

  const inserted = await dbInsert('users', snakeData, USER_JSONB_COLS);
  return mapUserFromDb(inserted);
}

export async function updateUser(id: string, updatedData: Partial<User>): Promise<User | null> {
  try {
    const payload = { ...updatedData };
    if (payload.email) {
      payload.email = payload.email.trim().toLowerCase();
    }
    if (payload.isSubscribed !== undefined) {
      const existingLayout = payload.dashboardLayout ?? (await getUserById(id))?.dashboardLayout ?? {};
      payload.dashboardLayout = {
        ...existingLayout,
        isSubscribed: Boolean(payload.isSubscribed),
      };
    }
    const snakeData = mapKeysToSnake(payload);
    delete snakeData.id;
    delete snakeData.is_subscribed;
    if (snakeData.company_id === '') snakeData.company_id = null;

    const updated = await dbUpdateById('users', id, snakeData, USER_JSONB_COLS);
    if (!updated) return null;
    return mapUserFromDb(updated);
  } catch (error) {
    console.error('Error updating user:', error);
    return null;
  }
}

export async function deleteUser(id: string): Promise<void> {
  try {
    await dbQuery('DELETE FROM users WHERE id = $1', [id]);
  } catch (error) {
    console.error('Error deleting user:', error);
    throw new Error("Impossibile eliminare l'utente.");
  }
}

export async function authenticateUser(email: string): Promise<User | null> {
  return getUserByEmail(email);
}

// --- INTERVENTION MANAGEMENT ---

export async function getInterventions(companyId?: string): Promise<Intervention[]> {
  try {
    const rows = companyId
      ? await dbQueryAll('SELECT * FROM interventions WHERE is_maintenance = false AND company_id = $1', [companyId])
      : await dbQueryAll('SELECT * FROM interventions WHERE is_maintenance = false');
    return rows.map((item) => mapInterventionFromDb<Intervention>(item));
  } catch (error) {
    console.error('Error fetching interventions:', error);
    return [];
  }
}

export async function getInterventionById(id: string): Promise<Intervention | null> {
  try {
    const row = await dbQueryOne('SELECT * FROM interventions WHERE id = $1', [id]);
    if (!row) return null;
    return mapInterventionFromDb<Intervention>(row);
  } catch (error) {
    console.error('Error fetching intervention by ID:', error);
    return null;
  }
}

const ALLOWED_INTERVENTION_COLUMNS = new Set([
  'id', 'title', 'client_id', 'type', 'description', 'priority', 'sla', 'status',
  'assigned_operator_ids', 'created_at', 'due_date', 'completed_at', 'time_spent',
  'materials_used', 'cost', 'photos', 'client_signature', 'updates', 'attachments',
  'work_logs', 'company_id', 'is_maintenance', 'is_featured', 'featured_order',
  'recurrence_months', 'checklist', 'next_due_date'
]);

function filterInterventionColumns(snakeObj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key of Object.keys(snakeObj)) {
    if (ALLOWED_INTERVENTION_COLUMNS.has(key)) {
      result[key] = snakeObj[key];
    }
  }
  return result;
}

export async function addIntervention(interventionData: Omit<Intervention, 'id' | 'createdAt'>): Promise<Intervention> {
  try {
    const payload = {
      id: (interventionData as any).id || uuidv4(),
      ...interventionData,
      createdAt: new Date().toISOString(),
      isMaintenance: false,
    };
    const snakeData = filterInterventionColumns(mapKeysToSnake(payload));
    const inserted = await dbInsert('interventions', snakeData, INTERVENTION_JSONB_COLS);
    const intervention = mapInterventionFromDb<Intervention>(inserted);

    // Notifications logic
    try {
      triggerNewInterventionNotification(intervention as any).catch((err) =>
        console.error('Error triggering new intervention notification:', err)
      );
      if (intervention.assignedOperatorIds && intervention.assignedOperatorIds.length > 0) {
        const company = await getCompanyById(intervention.companyId);
        const assignerName = company?.name || 'Amministratore';
        const client = await getUserById(intervention.clientId);
        const clientName = client?.name || 'Cliente';

        for (const opId of intervention.assignedOperatorIds) {
          const operator = await getUserById(opId);
          if (operator && operator.email) {
            triggerAssignedInterventionNotification({
              recipientEmail: operator.email,
              interventionId: intervention.id,
              interventionTitle: intervention.title,
              interventionPriority: intervention.priority,
              interventionDueDate: intervention.dueDate || undefined,
              clientName,
              assignerName,
              resendConfig: {
                apiKey: company?.resendApiKey || '',
                from: company?.senderEmail || '',
              },
              companyId: intervention.companyId,
            }).catch((err) => console.error(`Error triggering assignment notification for operator ${opId}:`, err));
          }
        }
      }
    } catch (notifErr) {
      console.error('Notification error:', notifErr);
    }

    return intervention;
  } catch (error) {
    console.error('Error adding intervention:', error);
    throw new Error('Failed to add intervention.');
  }
}

export async function updateIntervention(id: string, updatedData: Partial<Intervention>): Promise<Intervention | null> {
  try {
    const snakeData = filterInterventionColumns(mapKeysToSnake(updatedData));
    delete snakeData.id;
    delete snakeData.created_at;

    const updated = await dbUpdateById('interventions', id, snakeData, INTERVENTION_JSONB_COLS);
    if (!updated) return null;
    return mapInterventionFromDb<Intervention>(updated);
  } catch (error) {
    console.error('Error updating intervention:', error);
    return null;
  }
}

export async function deleteIntervention(id: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM interventions WHERE id = $1', [id]);
    return true;
  } catch (error) {
    console.error('Error deleting intervention:', error);
    return false;
  }
}

// --- SCHEDULED MAINTENANCE MANAGEMENT ---

export async function getScheduledMaintenances(companyId?: string): Promise<ScheduledMaintenance[]> {
  try {
    const rows = companyId
      ? await dbQueryAll('SELECT * FROM interventions WHERE is_maintenance = true AND company_id = $1', [companyId])
      : await dbQueryAll('SELECT * FROM interventions WHERE is_maintenance = true');
    return rows.map((item) => mapInterventionFromDb<ScheduledMaintenance>(item));
  } catch (error) {
    console.error('Error fetching scheduled maintenances:', error);
    return [];
  }
}

export async function addScheduledMaintenance(
  data: Omit<ScheduledMaintenance, 'id' | 'createdAt' | 'isMaintenance'>
): Promise<ScheduledMaintenance> {
  try {
    const cleanPayload = { ...data };
    delete (cleanPayload as any).dueTime;
    delete (cleanPayload as any).assignedOperatorId;
    delete (cleanPayload as any).periodicity;
    const payload = {
      id: (cleanPayload as any).id || uuidv4(),
      ...cleanPayload,
      createdAt: new Date().toISOString(),
      isMaintenance: true,
    };
    const snakeData = filterInterventionColumns(mapKeysToSnake(payload));
    const inserted = await dbInsert('interventions', snakeData, INTERVENTION_JSONB_COLS);
    return mapInterventionFromDb<ScheduledMaintenance>(inserted);
  } catch (error) {
    console.error('Error adding scheduled maintenance:', error);
    throw new Error('Failed to add scheduled maintenance.');
  }
}

export async function updateScheduledMaintenance(
  id: string,
  data: Partial<ScheduledMaintenance>
): Promise<ScheduledMaintenance | null> {
  try {
    const cleanPayload = { ...data };
    delete (cleanPayload as any).dueTime;
    delete (cleanPayload as any).assignedOperatorId;
    delete (cleanPayload as any).periodicity;
    const snakeData = filterInterventionColumns(mapKeysToSnake(cleanPayload));
    delete snakeData.id;
    delete snakeData.created_at;
    const updated = await dbUpdateById('interventions', id, snakeData, INTERVENTION_JSONB_COLS);
    if (!updated) return null;
    return mapInterventionFromDb<ScheduledMaintenance>(updated);
  } catch (error) {
    console.error('Error updating scheduled maintenance:', error);
    return null;
  }
}

export async function deleteScheduledMaintenance(id: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM interventions WHERE id = $1', [id]);
    return true;
  } catch (error) {
    console.error('Error deleting scheduled maintenance:', error);
    return false;
  }
}

// --- SURVEY MANAGEMENT ---

export async function getSurveys(companyId?: string): Promise<any[]> {
  try {
    const rows = companyId
      ? await dbQueryAll('SELECT * FROM surveys WHERE company_id = $1', [companyId])
      : await dbQueryAll('SELECT * FROM surveys');
    return rows.map((item) => mapKeysToCamel(item));
  } catch (error) {
    console.error('Error fetching surveys:', error);
    return [];
  }
}

export async function addSurvey(surveyData: any): Promise<any> {
  try {
    const snakeData = mapKeysToSnake({
      id: surveyData.id || uuidv4(),
      ...surveyData,
      createdAt: new Date().toISOString(),
    });
    const inserted = await dbInsert('surveys', snakeData, SURVEY_JSONB_COLS);
    return mapKeysToCamel(inserted);
  } catch (error) {
    console.error('Error adding survey:', error);
    throw new Error('Failed to add survey.');
  }
}

export async function updateSurvey(id: string, updatedData: any): Promise<any> {
  try {
    const snakeData = mapKeysToSnake(updatedData);
    delete snakeData.id;
    const updated = await dbUpdateById('surveys', id, snakeData, SURVEY_JSONB_COLS);
    if (!updated) return null;
    return mapKeysToCamel(updated);
  } catch (error) {
    console.error('Error updating survey:', error);
    return null;
  }
}

export async function deleteSurvey(id: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM surveys WHERE id = $1', [id]);
    return true;
  } catch (error) {
    console.error('Error deleting survey:', error);
    return false;
  }
}

// --- APPOINTMENTS MANAGEMENT ---

const ALLOWED_APPOINTMENT_COLUMNS = new Set([
  'id', 'title', 'client_id', 'address', 'latitude', 'longitude', 'date',
  'assigned_operator_id', 'notes', 'status', 'created_at', 'company_id'
]);

function filterAppointmentColumns(snakeObj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key of Object.keys(snakeObj)) {
    if (ALLOWED_APPOINTMENT_COLUMNS.has(key)) {
      result[key] = snakeObj[key];
    }
  }
  return result;
}

export async function getAppointments(companyId?: string): Promise<Appointment[]> {
  try {
    const rows = companyId
      ? await dbQueryAll('SELECT * FROM appointments WHERE company_id = $1', [companyId])
      : await dbQueryAll('SELECT * FROM appointments');
    return rows.map((item) => mapKeysToCamel<Appointment>(item));
  } catch (error) {
    console.error('Error fetching appointments:', error);
    return [];
  }
}

export async function addAppointment(appointmentData: Omit<Appointment, 'id' | 'createdAt'>): Promise<Appointment> {
  try {
    const payload = {
      id: (appointmentData as any).id || uuidv4(),
      ...appointmentData,
      createdAt: new Date().toISOString(),
    };
    const snakeData = filterAppointmentColumns(mapKeysToSnake(payload));
    const inserted = await dbInsert('appointments', snakeData);
    return mapKeysToCamel<Appointment>(inserted);
  } catch (error) {
    console.error('Error adding appointment:', error);
    throw new Error('Failed to add appointment.');
  }
}

export async function updateAppointment(id: string, updatedData: Partial<Appointment>): Promise<Appointment | null> {
  try {
    const snakeData = filterAppointmentColumns(mapKeysToSnake(updatedData));
    delete snakeData.id;
    delete snakeData.created_at;
    const updated = await dbUpdateById('appointments', id, snakeData);
    if (!updated) return null;
    return mapKeysToCamel<Appointment>(updated);
  } catch (error) {
    console.error('Error updating appointment:', error);
    return null;
  }
}

export async function deleteAppointment(id: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM appointments WHERE id = $1', [id]);
    return true;
  } catch (error) {
    console.error('Error deleting appointment:', error);
    return false;
  }
}

// --- NOTIFICATIONS MANAGEMENT ---

export async function getNotifications(userId?: string, companyId?: string): Promise<Notification[]> {
  try {
    let rows: any[];
    if (userId && companyId) {
      rows = await dbQueryAll(
        'SELECT * FROM notifications WHERE company_id = $1 AND (user_id = $2 OR user_id IS NULL) ORDER BY created_at DESC',
        [companyId, userId]
      );
    } else if (userId) {
      rows = await dbQueryAll('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    } else if (companyId) {
      rows = await dbQueryAll('SELECT * FROM notifications WHERE company_id = $1 ORDER BY created_at DESC', [companyId]);
    } else {
      rows = await dbQueryAll('SELECT * FROM notifications ORDER BY created_at DESC');
    }
    return rows.map((item) => mapKeysToCamel<Notification>(item));
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return [];
  }
}

export async function addNotification(
  notificationData: Omit<Notification, 'id' | 'createdAt' | 'read'>
): Promise<Notification> {
  try {
    const payload = {
      id: (notificationData as any).id || uuidv4(),
      ...notificationData,
      read: false,
      createdAt: new Date().toISOString(),
    };
    const snakeData = mapKeysToSnake(payload);
    const inserted = await dbInsert('notifications', snakeData);
    return mapKeysToCamel<Notification>(inserted);
  } catch (error) {
    console.error('Error adding notification:', error);
    throw new Error('Failed to add notification.');
  }
}

export async function markNotificationAsRead(id: string): Promise<void> {
  try {
    await dbQuery('UPDATE notifications SET read = true WHERE id = $1', [id]);
  } catch (error) {
    console.error('Error marking notification as read:', error);
  }
}

export async function markNotificationsAsRead(userId: string, notificationIds?: string[]): Promise<void> {
  try {
    if (notificationIds && notificationIds.length > 0) {
      await dbQuery('UPDATE notifications SET read = true WHERE id = ANY($1::text[]) AND (user_id = $2 OR user_id IS NULL)', [notificationIds, userId]);
    } else {
      await dbQuery('UPDATE notifications SET read = true WHERE user_id = $1', [userId]);
    }
  } catch (error) {
    console.error('Error marking notifications as read:', error);
  }
}

export async function markRelatedNotificationsAsRead(userId: string, relatedInterventionId: string): Promise<void> {
  if (!userId || !relatedInterventionId) return;
  try {
    await dbQuery(
      'UPDATE notifications SET read = true WHERE related_intervention_id = $1 AND (user_id = $2 OR user_id IS NULL) AND read = false',
      [relatedInterventionId, userId]
    );
  } catch (error) {
    console.error('Error marking related notifications as read:', error);
  }
}

export async function deleteNotification(id: string): Promise<void> {
  try {
    await dbQuery('DELETE FROM notifications WHERE id = $1', [id]);
  } catch (error) {
    console.error('Error deleting notification:', error);
  }
}

export async function hasRecentAlertNotification(relatedInterventionId: string, sinceIso: string): Promise<boolean> {
  try {
    const row = await dbQueryOne(
      "SELECT id FROM notifications WHERE related_intervention_id = $1 AND type = 'alert' AND created_at >= $2 LIMIT 1",
      [relatedInterventionId, sinceIso]
    );
    return !!row;
  } catch (error) {
    console.error('Error checking recent alert notification:', error);
    return false;
  }
}

// --- PASSWORD RESET & AUTOLOGIN TOKENS ---

export async function createPasswordResetToken(userId: string, companyId: string): Promise<string> {
  const token = uuidv4();
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  try {
    await dbInsert('password_reset_tokens', {
      id: uuidv4(),
      user_id: userId,
      company_id: companyId,
      token,
      expires_at: expiresAt,
    });
    return token;
  } catch (error) {
    console.error('Error creating password reset token:', error);
    throw new Error('Failed to create password reset token.');
  }
}

export async function getPasswordResetToken(token: string): Promise<PasswordResetToken | null> {
  try {
    const row = await dbQueryOne('SELECT * FROM password_reset_tokens WHERE token = $1 LIMIT 1', [token]);
    if (!row) return null;
    return mapKeysToCamel<PasswordResetToken>(row);
  } catch (error) {
    console.error('Error fetching password reset token:', error);
    return null;
  }
}

export async function deletePasswordResetToken(tokenId: string): Promise<void> {
  try {
    await dbQuery('DELETE FROM password_reset_tokens WHERE id = $1', [tokenId]);
  } catch (error) {
    console.error('Error deleting password reset token:', error);
  }
}

export async function resetUserPassword(token: string, newPassword: string): Promise<{ success: boolean; message: string }> {
  try {
    const tokenObj = await getPasswordResetToken(token);
    if (!tokenObj) {
      return { success: false, message: 'Token non valido o scaduto.' };
    }
    if (new Date(tokenObj.expiresAt) < new Date()) {
      await deletePasswordResetToken(tokenObj.id);
      return { success: false, message: 'Token scaduto.' };
    }
    const user = await getUserById(tokenObj.userId);
    if (!user) {
      return { success: false, message: 'Utente non trovato.' };
    }
    await updateUser(user.id, { password: newPassword });
    await deletePasswordResetToken(tokenObj.id);
    return { success: true, message: 'Password aggiornata con successo!' };
  } catch (error: any) {
    console.error('Error resetting user password:', error);
    return { success: false, message: 'Impossibile aggiornare la password.' };
  }
}

export async function createAutologinToken(userId: string, companyId?: string): Promise<string> {
  const token = uuidv4();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600000).toISOString();
  try {
    let resolvedCompanyId = companyId;
    if (!resolvedCompanyId) {
      const user = await getUserById(userId);
      resolvedCompanyId = user?.companyId || 'none';
    }
    await dbInsert('autologin_tokens', {
      id: uuidv4(),
      user_id: userId,
      company_id: resolvedCompanyId,
      token,
      expires_at: expiresAt,
    });
    return token;
  } catch (error) {
    console.error('Error creating autologin token:', error);
    throw new Error('Failed to create autologin token.');
  }
}

export async function getAutologinToken(token: string): Promise<AutologinToken | null> {
  try {
    const row = await dbQueryOne('SELECT * FROM autologin_tokens WHERE token = $1 LIMIT 1', [token]);
    if (!row) return null;
    return mapKeysToCamel<AutologinToken>(row);
  } catch (error) {
    console.error('Error fetching autologin token:', error);
    return null;
  }
}

export async function deleteAutologinToken(tokenId: string): Promise<void> {
  try {
    await dbQuery('DELETE FROM autologin_tokens WHERE id = $1', [tokenId]);
  } catch (error) {
    console.error('Error deleting autologin token:', error);
  }
}

// --- SUPPORT TICKETS MANAGEMENT ---

export async function getSupportTickets(companyId?: string, clientId?: string): Promise<SupportTicket[]> {
  try {
    let rows: any[];
    if (companyId && clientId) {
      rows = await dbQueryAll('SELECT * FROM support_tickets WHERE company_id = $1 AND client_id = $2', [
        companyId,
        clientId,
      ]);
    } else if (companyId) {
      rows = await dbQueryAll('SELECT * FROM support_tickets WHERE company_id = $1', [companyId]);
    } else if (clientId) {
      rows = await dbQueryAll('SELECT * FROM support_tickets WHERE client_id = $1', [clientId]);
    } else {
      rows = await dbQueryAll('SELECT * FROM support_tickets');
    }
    return rows.map((item) => mapKeysToCamel<SupportTicket>(item));
  } catch (error) {
    console.error('Error fetching support tickets:', error);
    return [];
  }
}

export async function getSupportTicketById(ticketId: string): Promise<SupportTicket | null> {
  try {
    const row = await dbQueryOne('SELECT * FROM support_tickets WHERE id = $1', [ticketId]);
    if (!row) return null;
    return mapKeysToCamel<SupportTicket>(row);
  } catch (error) {
    console.error('Error fetching support ticket by ID:', error);
    return null;
  }
}

export async function sendSupportTicketEmailNotification(
  companyId: string,
  ticket: SupportTicket,
  isNewTicket: boolean,
  sender: User
): Promise<void> {
  try {
    const company = await getCompanyById(companyId);
    if (!company) return;

    const usersInCompany = await getUsers(companyId);
    const adminUsers = usersInCompany.filter((u) => u.role === 'Admin');

    const recipients = isNewTicket
      ? adminUsers
      : sender.role === 'Admin'
      ? usersInCompany.filter((u) => u.id === ticket.clientId)
      : adminUsers;

    const resendConfig =
      company.resendApiKey && company.senderEmail
        ? { apiKey: company.resendApiKey, from: company.senderEmail }
        : undefined;

    const baseUrl = resolvePlatformBaseUrl(company.platformUrl);

    for (const recipient of recipients) {
      if (recipient.email) {
        await triggerSupportTicketNotification({
          recipientEmail: recipient.email,
          recipientName: recipient.name,
          ticket,
          isNewTicket,
          ticketLink: `${baseUrl}/dashboard/support?ticketId=${encodeURIComponent(ticket.id)}`,
          resendConfig,
        });
      }
    }
  } catch (error) {
    console.error('Error sending support ticket notification:', error);
  }
}

export async function addSupportTicket(ticketData: {
  clientId: string;
  clientName: string;
  companyId: string;
  subject: string;
  messageText: string;
  ticketType?: 'client_support' | 'distributor_support';
  attachments?: Attachment[];
}): Promise<SupportTicket> {
  const now = new Date().toISOString();
  const initialMessage: SupportMessage = {
    id: uuidv4(),
    senderId: ticketData.clientId,
    senderName: ticketData.clientName,
    text: ticketData.messageText,
    createdAt: now,
    attachments: ticketData.attachments || [],
  };

  const newTicketPayload = {
    id: (ticketData as any).id || uuidv4(),
    clientId: ticketData.clientId,
    clientName: ticketData.clientName,
    companyId: ticketData.companyId,
    subject: ticketData.subject,
    status: 'Aperto' as SupportTicketStatus,
    createdAt: now,
    updatedAt: now,
    messages: [initialMessage],
    ticketType: ticketData.ticketType || 'client_support',
  };

  const snakeData = mapKeysToSnake(newTicketPayload);
  const inserted = await dbInsert('support_tickets', snakeData, TICKET_JSONB_COLS);
  const createdTicket = mapKeysToCamel<SupportTicket>(inserted);

  try {
    const clientUser = await getUserById(ticketData.clientId);
    if (clientUser) {
      await sendSupportTicketEmailNotification(ticketData.companyId, createdTicket, true, clientUser);
    }

    const companyUsers = await getUsers(ticketData.companyId);
    const admins = companyUsers.filter((u) => u.role === 'Admin' || u.role === 'Creator');
    for (const admin of admins) {
      await addNotification({
        userId: admin.id,
        companyId: ticketData.companyId,
        message: `Nuovo ticket da ${ticketData.clientName}: "${ticketData.subject}"`,
        type: 'support_ticket',
        relatedInterventionId: createdTicket.id,
      }).catch((e) => console.error('Error adding ticket notification for admin:', e));
    }
  } catch (notifErr) {
    console.error('Failed to send support ticket notifications:', notifErr);
  }

  return createdTicket;
}

export async function addSupportMessage(
  ticketId: string,
  sender: User,
  messageText: string,
  attachments?: Attachment[]
): Promise<SupportTicket | null> {
  const ticket = await getSupportTicketById(ticketId);
  if (!ticket) return null;

  const newMessage: SupportMessage = {
    id: uuidv4(),
    senderId: sender.id,
    senderName: sender.name,
    text: messageText,
    createdAt: new Date().toISOString(),
    attachments: attachments || [],
  };

  const updatedMessages = [...(ticket.messages || []), newMessage];
  const updatedAt = new Date().toISOString();

  // Business rule: staff reply to non-closed ticket auto-transitions to 'In Lavorazione'
  const isStaff =
    sender.role === 'Admin' ||
    sender.role === 'Operator' ||
    sender.role === 'Creator' ||
    sender.role === 'Distributor' ||
    sender.role === 'DistributorAdmin';
  const newStatus = isStaff && ticket.status !== 'Chiuso' ? 'In Lavorazione' : ticket.status;

  const updated = await dbUpdateById(
    'support_tickets',
    ticketId,
    { messages: updatedMessages, updated_at: updatedAt, status: newStatus },
    TICKET_JSONB_COLS
  );
  if (!updated) return null;
  const updatedTicket = mapKeysToCamel<SupportTicket>(updated);

  try {
    await sendSupportTicketEmailNotification(ticket.companyId, updatedTicket, false, sender);

    if (sender.role === 'Client') {
      const companyUsers = await getUsers(ticket.companyId);
      const admins = companyUsers.filter((u) => u.role === 'Admin' || u.role === 'Creator');
      for (const admin of admins) {
        await addNotification({
          userId: admin.id,
          companyId: ticket.companyId,
          message: `Nuovo messaggio da ${sender.name} sul ticket: "${ticket.subject}"`,
          type: 'support_ticket',
          relatedInterventionId: ticket.id,
        }).catch((e) => console.error('Error adding message notification for admin:', e));
      }
    } else if (ticket.clientId && ticket.clientId !== sender.id) {
      await addNotification({
        userId: ticket.clientId,
        companyId: ticket.companyId,
        message: `Nuova risposta da ${sender.name} sul ticket: "${ticket.subject}"`,
        type: 'support_ticket',
        relatedInterventionId: ticket.id,
      }).catch((e) => console.error('Error adding message notification for client:', e));
    }
  } catch (emailErr) {
    console.error('Failed to send support ticket response notifications:', emailErr);
  }

  return updatedTicket;
}

export async function updateSupportTicketStatus(
  ticketId: string,
  status: SupportTicketStatus,
  updater?: User
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const updated = await dbUpdateById('support_tickets', ticketId, { status, updated_at: updatedAt });

  if (updated && updater) {
    const ticket = mapKeysToCamel<SupportTicket>(updated);
    await sendSupportTicketEmailNotification(ticket.companyId, ticket, false, updater);
  }
}

export async function deleteSupportTicket(ticketId: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM notifications WHERE related_intervention_id = $1', [ticketId]);
    await dbQuery('DELETE FROM support_tickets WHERE id = $1', [ticketId]);
    return true;
  } catch (error) {
    console.error('Error deleting support ticket:', error);
    return false;
  }
}

// --- DISTRIBUTOR QUOTES ---

export async function getQuotesForCompany(companyId: string): Promise<DistributorQuote[]> {
  if (!companyId) return [];
  try {
    const rows = await dbQueryAll('SELECT * FROM distributor_quotes WHERE company_id = $1', [companyId]);
    const results = rows.map((item) => mapKeysToCamel<DistributorQuote>(item));
    return results.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  } catch (error) {
    console.error('Error fetching quotes for company:', error);
    return [];
  }
}

export async function getQuotesForDistributor(distributorId: string): Promise<DistributorQuote[]> {
  if (!distributorId) return [];
  try {
    const rows = await dbQueryAll('SELECT * FROM distributor_quotes WHERE distributor_id = $1', [distributorId]);
    const results = rows.map((item) => mapKeysToCamel<DistributorQuote>(item));
    return results.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  } catch (error) {
    console.error('Error fetching quotes for distributor:', error);
    return [];
  }
}

export async function addDistributorQuote(data: {
  distributorId: string;
  distributorName: string;
  companyId: string;
  fileName: string;
  fileDataUri: string;
  riferimento?: string;
  scadenza?: string;
  description?: string;
}): Promise<DistributorQuote> {
  const newId = generateShortId();
  const now = new Date().toISOString();
  const uploadResult = await uploadFileToSupabase(data.fileDataUri, data.fileName, 'quotes');
  if (uploadResult.error) {
    throw new Error(uploadResult.error || 'Errore durante il caricamento del file sullo storage locale.');
  }
  const gcsObjectPath = uploadResult.url;

  let textContent: string | undefined;
  try {
    const pdfParseMod = await import('pdf-parse');
    const pdfParse = typeof pdfParseMod === 'function' ? pdfParseMod : (pdfParseMod as any).default || pdfParseMod;
    const base64Data = data.fileDataUri.split(',')[1];
    const pdfBuffer = Buffer.from(base64Data, 'base64');
    const parsed = await pdfParse(pdfBuffer);
    textContent = parsed.text?.slice(0, 10000) || undefined;
  } catch (pdfErr) {
    console.warn('[addDistributorQuote] PDF text extraction failed (non-blocking):', pdfErr);
  }

  const newQuote: DistributorQuote = {
    id: newId,
    distributorId: data.distributorId,
    distributorName: data.distributorName,
    companyId: data.companyId,
    fileName: data.fileName,
    gcsPath: gcsObjectPath,
    ...(data.riferimento ? { riferimento: data.riferimento } : {}),
    ...(data.scadenza ? { scadenza: data.scadenza } : {}),
    ...(data.description ? { description: data.description } : {}),
    ...(textContent ? { textContent } : {}),
    uploadedAt: now,
  };

  const snakeData = mapKeysToSnake(newQuote);
  await dbInsert('distributor_quotes', snakeData);
  return newQuote;
}

export async function deleteDistributorQuote(quoteId: string): Promise<boolean> {
  try {
    await dbQuery('DELETE FROM distributor_quotes WHERE id = $1', [quoteId]);
    return true;
  } catch (error) {
    console.error('Error deleting quote:', error);
    return false;
  }
}

export async function updateDistributorQuote(
  quoteId: string,
  data: { riferimento?: string; scadenza?: string; description?: string }
): Promise<boolean> {
  try {
    const snakeData = mapKeysToSnake(data);
    await dbUpdateById('distributor_quotes', quoteId, snakeData);
    return true;
  } catch (error) {
    console.error('Error updating quote:', error);
    return false;
  }
}

// --- DISTRIBUTOR OPERATORS ---

export async function getOperatorsByDistributorId(distributorId: string): Promise<User[]> {
  if (!distributorId) return [];
  try {
    const rows = await dbQueryAll('SELECT * FROM users WHERE distributor_id = $1', [distributorId]);
    return rows.map((u) => mapUserFromDb(u));
  } catch (error) {
    console.error('Error fetching operators:', error);
    return [];
  }
}

export interface OperatorStat {
  operatorId: string;
  operatorName: string;
  operatorEmail: string;
  role: UserRole;
  ticketsHandled: number;
  quotesUploaded: number;
  avgResponseMinutes: number | null;
}

export async function getOperatorStats(distributorId: string): Promise<OperatorStat[]> {
  const operators = await getOperatorsByDistributorId(distributorId);
  if (operators.length === 0) return [];

  const quotes = await getQuotesForDistributor(distributorId);
  const companies = await getCompaniesByDistributorId(distributorId);
  const companyIds = companies.map((c) => c.id);

  let allTickets: SupportTicket[] = [];
  if (companyIds.length > 0) {
    const rows = await dbQueryAll('SELECT * FROM support_tickets WHERE company_id = ANY($1::text[])', [companyIds]);
    allTickets = rows.map((t) => mapKeysToCamel<SupportTicket>(t));
  }

  return operators.map((op) => {
    let ticketsHandled = 0;
    let totalResponseMinutes = 0;
    let responseCount = 0;

    for (const ticket of allTickets) {
      const messages: SupportMessage[] = ticket.messages || [];
      const opMessages = messages.filter((m: any) => m.senderId === op.id);
      if (opMessages.length > 0) {
        ticketsHandled++;
        const createdAt = new Date(ticket.createdAt).getTime();
        const sorted = [...opMessages].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
        if (sorted[0]?.createdAt) {
          const mins = (new Date(sorted[0].createdAt).getTime() - createdAt) / 60000;
          if (mins >= 0) {
            totalResponseMinutes += mins;
            responseCount++;
          }
        }
      }
    }

    const quotesUploaded = quotes.filter((q) => (q as any).operatorId === op.id).length;

    return {
      operatorId: op.id,
      operatorName: op.name,
      operatorEmail: op.email,
      role: op.role,
      ticketsHandled,
      quotesUploaded,
      avgResponseMinutes: responseCount > 0 ? Math.round(totalResponseMinutes / responseCount) : null,
    };
  });
}

export async function getClients(companyId?: string): Promise<User[]> {
  const users = await getUsers(companyId);
  return users.filter((u) => u.role === 'Client');
}

export async function getSupportTicketsForDistributor(distributorId: string): Promise<SupportTicket[]> {
  const companies = await getCompaniesByDistributorId(distributorId);
  const companyIds = companies.map((c) => c.id);
  if (companyIds.length === 0) return [];
  const rows = await dbQueryAll('SELECT * FROM support_tickets WHERE company_id = ANY($1::text[])', [companyIds]);
  return rows.map((item) => mapKeysToCamel<SupportTicket>(item));
}

export async function consumeAutologinToken(token: string): Promise<AutologinToken | null> {
  const foundToken = await getAutologinToken(token);
  if (!foundToken) return null;
  await deleteAutologinToken(foundToken.id!);
  if (new Date(foundToken.expiresAt) < new Date()) return null;
  return foundToken;
}

export async function markInterventionUpdateAsRead(interventionId: string, userId: string): Promise<void> {
  const intervention = await getInterventionById(interventionId);
  if (!intervention) return;
  const updates = (intervention.updates || []).map((u) => ({
    ...u,
    readBy: u.readBy?.includes(userId) ? u.readBy : [...(u.readBy || []), userId],
  }));
  await updateIntervention(interventionId, { updates });
}

// --- ASYNC ALIASES (required for Next.js 'use server' module) ---

export async function getAllInterventions(companyId?: string): Promise<Intervention[]> {
  return getInterventions(companyId);
}

export async function getAllAppointments(companyId?: string): Promise<Appointment[]> {
  return getAppointments(companyId);
}

export async function getAllNotifications(userId: string = ''): Promise<Notification[]> {
  return getNotifications(userId);
}

export async function getAllSupportTickets(companyId?: string, clientId?: string): Promise<SupportTicket[]> {
  return getSupportTickets(companyId, clientId);
}

export async function getScheduledMaintenance(companyId?: string): Promise<ScheduledMaintenance[]> {
  return getScheduledMaintenances(companyId);
}

export async function getClient(id: string): Promise<User | null> {
  return getUserById(id);
}

export async function getOperator(id: string): Promise<User | null> {
  return getUserById(id);
}
