import { z } from 'zod';
import { router, protectedProcedure, publicProcedure } from '../trpc.js';
import { db } from '../db.js';
import { organizations } from '../schema.js';
import { eq } from 'drizzle-orm';

export const DEFAULT_BRANDING = {
  primary_color:              '#406B93',
  secondary_color:            '#E2DAE6',
  accent_color:               '#EEF3F7',
  background_color:           '#E9E1ED',
  card_background_color:      '#FFFFFF',
  text_color:                 '#2F2F2F',
  button_text_color:          '#FFFFFF',
  logo_url:                   null as string | null,
  login_background_type:      'gradient' as 'gradient' | 'solid' | 'image',
  login_background_value:     'linear-gradient(145deg, #E3DBE7 0%, #CFC7D3 40%, #C3BBC7 100%)',
  border_radius:              8,
  font_size:                  13,
  sidebar_color:              '#132238',
  sidebar_text_color:         '#E5E7EB',
  sidebar_active_color:       '#406B93',
  opening_transition:         'none'       as 'none' | 'fade' | 'slide' | 'zoom' | 'split_center',
  view_mode:                  'normal'     as 'normal' | 'compact' | 'wide',
  fullscreen_on_start:        false,
  remember_window_size:       true,
  startup_page:               'dashboard'  as 'dashboard' | 'sales' | 'pos' | 'accounting' | 'last_opened',
  /** The surfaces' shades: cream, or the neutral grey of the same lightness. */
  tone:                       'lilac'      as 'cream' | 'grey' | 'rose' | 'lilac' | 'rosegrey' | 'bluegrey' | 'steel',
  /** How the modules' tabs at the top look: flat, raised (3D) or glossy. */
  tab_style:                  'flat'       as 'flat' | 'raised' | 'glossy',
};

export type BrandingSettings = typeof DEFAULT_BRANDING;

function canManageBranding(user: { role: string; extraPermissions?: Record<string, boolean> | null }): boolean {
  if (['admin', 'superadmin'].includes(user.role)) return true;
  return user.extraPermissions?.manage_branding === true;
}

const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'كود اللون لازم يكون زي #406B93').optional();
/** Uploaded here, or kept from before uploads existed. */
const image = z.string().regex(/^(\/uploads\/branding\/[\w.-]+|https?:\/\/\S+|data:image\/(png|jpeg|webp);base64,\S+)$/, 'ارفع الصورة من جهازك');

const BrandingInputSchema = z.object({
  primary_color:              color,
  secondary_color:            color,
  accent_color:               color,
  background_color:           color,
  card_background_color:      color,
  text_color:                 color,
  button_text_color:          color,
  logo_url:                   image.nullable().optional(),
  login_background_type:      z.enum(['gradient', 'solid', 'image']).optional(),
  login_background_value:     z.string().max(2000).optional(),
  border_radius:              z.number().min(0).max(24).optional(),
  font_size:                  z.number().min(10).max(18).transform((size) => Math.min(16, Math.max(12, size))).optional(),
  sidebar_color:              color,
  sidebar_text_color:         color,
  sidebar_active_color:       color,
  opening_transition:         z.enum(['none', 'fade', 'slide', 'zoom', 'split_center']).optional(),
  view_mode:                  z.enum(['normal', 'compact', 'wide']).optional(),
  fullscreen_on_start:        z.boolean().optional(),
  remember_window_size:       z.boolean().optional(),
  startup_page:               z.enum(['dashboard', 'sales', 'pos', 'accounting', 'last_opened']).optional(),
  tone:                       z.enum(['cream', 'grey', 'rose', 'lilac', 'rosegrey', 'bluegrey', 'steel']).optional(),
  tab_style:                  z.enum(['flat', 'raised', 'glossy']).optional(),
});

/**
 * What was saved over the default look. Colours saved before shades existed are the
 * cream look's: they keep the cream shades, whatever the default has become.
 */
export const withDefaults = (stored: Partial<BrandingSettings> | null | undefined): BrandingSettings => ({
  ...DEFAULT_BRANDING, ...(stored?.background_color && !stored.tone ? { tone: 'cream' as const } : {}), ...(stored ?? {}),
});

export async function fetchOrgBranding(orgId?: number): Promise<BrandingSettings> {
  try {
    const org = orgId
      ? await db.query.organizations.findFirst({ where: eq(organizations.id, orgId) })
      : await db.query.organizations.findFirst({ orderBy: (o, { asc }) => [asc(o.id)] });
    if (!org) return DEFAULT_BRANDING;
    const stored = org.themeSettings as Partial<BrandingSettings> | null;
    return withDefaults(stored);
  } catch {
    return DEFAULT_BRANDING;
  }
}

export const brandingRouter = router({

  getSettings: publicProcedure
    .query(async () => fetchOrgBranding()),

  getSettingsAuth: protectedProcedure
    .query(async ({ ctx }) => fetchOrgBranding(ctx.user.orgId)),

  saveSettings: protectedProcedure
    .input(BrandingInputSchema)
    .mutation(async ({ input, ctx }) => {
      const user = ctx.user;
      if (!canManageBranding({ role: user.role, extraPermissions: user.extraPermissions as Record<string, boolean> | null })) {
        throw new Error('هذه العملية تتطلب صلاحية "إدارة هوية النظام"');
      }
      const current = await fetchOrgBranding(user.orgId);
      const merged = { ...current, ...input };
      await db.update(organizations)
        .set({ themeSettings: merged, updatedAt: new Date() })
        .where(eq(organizations.id, user.orgId));
      return { success: true, settings: merged };
    }),

  resetSettings: protectedProcedure
    .mutation(async ({ ctx }) => {
      const user = ctx.user;
      if (!canManageBranding({ role: user.role, extraPermissions: user.extraPermissions as Record<string, boolean> | null })) {
        throw new Error('هذه العملية تتطلب صلاحية "إدارة هوية النظام"');
      }
      await db.update(organizations)
        .set({ themeSettings: null, updatedAt: new Date() })
        .where(eq(organizations.id, user.orgId));
      return { success: true, settings: DEFAULT_BRANDING };
    }),
});
