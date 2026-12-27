'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentProfile } from '@/lib/user';
import { createClient } from '@/lib/supabase/server';
import { sendBroadcastBatch } from '@/lib/email';

/** Diffuser un message dans la boîte de réception plateforme de TOUS les élèves. */
export async function broadcastPlatform(
  title: string,
  body: string
): Promise<{ ok: boolean; error?: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, error: 'Non autorisé.' };
  const text = body.trim();
  if (!text) return { ok: false, error: 'Le message est vide.' };

  const supabase = createClient();
  const { error } = await supabase.from('announcements').insert({
    title: title.trim() || null,
    body: text,
    author_name: profile.full_name || "L'équipe",
    created_by: profile.id,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/messagerie');
  return { ok: true };
}

/** Récupère tous les comptes non-bannis : id + e-mail + is_admin. */
async function recipients(): Promise<{ id: string; email: string | null; is_admin: boolean }[]> {
  const supabase = createClient();
  const list: { id: string; email: string | null; is_admin: boolean }[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data } = await supabase
      .from('profiles')
      .select('id, email, is_admin, banned')
      .range(from, from + PAGE - 1);
    const rows = data ?? [];
    for (const r of rows) {
      if (!r.banned) {
        list.push({ id: r.id as string, email: (r.email as string) ?? null, is_admin: !!r.is_admin });
      }
    }
    if (rows.length < PAGE) break;
  }
  // Les comptes « formation seule » (cours sans accompagnement) ne reçoivent pas
  // les messages du programme : ils n'ont ni lives, ni communauté, ni messagerie.
  const { data: fo } = await supabase.rpc('formation_only_emails');
  const formationOnly = new Set(((fo as string[] | null) ?? []).map((e) => e.toLowerCase()));
  if (!formationOnly.size) return list;
  return list.filter((r) => !r.email || !formationOnly.has(r.email.toLowerCase()));
}

/** E-mails de TOUS les destinataires (élèves + admins), dédupliqués. */
function emailsOf(list: { email: string | null }[]): string[] {
  return Array.from(
    new Set(list.map((s) => s.email).filter((e): e is string => !!e).map((e) => e.toLowerCase()))
  );
}

/**
 * Envoyer un e-mail à TOUS les élèves ET déposer le même message dans leur
 * messagerie plateforme, comme si Mariane (assistante de M. Roméo) l'avait écrit.
 */
export async function broadcastEmail(
  subject: string,
  message: string
): Promise<{ ok: boolean; sent?: number; total?: number; inbox?: number; warning?: string; error?: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, error: 'Non autorisé.' };
  const sub = subject.trim();
  const msg = message.trim();
  if (!sub || !msg) return { ok: false, error: 'Sujet et message requis.' };
  if (!process.env.RESEND_API_KEY) {
    return { ok: false, error: "L'envoi d'e-mails n'est pas configuré (RESEND_API_KEY manquante)." };
  }

  const all = await recipients();
  if (!all.length) return { ok: false, error: 'Aucun destinataire trouvé.' };
  const studentsList = all.filter((r) => !r.is_admin); // messagerie : élèves seulement

  const supabase = createClient();

  // 1) Message dans la messagerie plateforme (fil « Mariane »), même contenu que le mail
  const inboxBody = `${sub}\n\n${msg}`;
  const rows = studentsList.map((s) => ({
    recipient: 'marianne',
    student_id: s.id,
    sender_id: profile.id,
    sender_name: 'Mariane',
    from_admin: true,
    broadcast: true, // envoi groupé : ignoré par la boîte des coachs
    body: inboxBody,
  }));
  let inbox = 0;
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const { error, count } = await supabase
      .from('support_messages')
      .insert(slice, { count: 'exact' });
    if (!error) inbox += count ?? slice.length;
  }

  // 2) E-mail (via Resend, API batch) à TOUS : élèves + admins (pour contrôle)
  const emails = emailsOf(all);
  const { sent, failed, error } = await sendBroadcastBatch(emails, sub, msg);

  return {
    ok: true,
    sent,
    total: emails.length,
    inbox,
    warning:
      failed > 0
        ? `${failed} e-mail(s) non envoyé(s)${error ? ` — Resend: ${error}` : ''}. ` +
          `Vérifie ton quota / plan Resend (le message est bien arrivé dans la messagerie de tous les élèves).`
        : undefined,
  };
}

/**
 * Renvoyer le DERNIER e-mail de diffusion à tous les élèves — e-mail SEUL,
 * sans recréer de message dans la messagerie (les élèves l'ont déjà reçu).
 * Sert à rattraper les envois qui avaient échoué (limite de débit Resend).
 */
export async function resendLastBroadcastEmail(): Promise<{
  ok: boolean;
  sent?: number;
  total?: number;
  warning?: string;
  error?: string;
}> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, error: 'Non autorisé.' };
  if (!process.env.RESEND_API_KEY) {
    return { ok: false, error: "L'envoi d'e-mails n'est pas configuré (RESEND_API_KEY manquante)." };
  }

  const supabase = createClient();
  const { data: last } = await supabase
    .from('support_messages')
    .select('body, created_at')
    .eq('recipient', 'marianne')
    .eq('from_admin', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!last?.body) return { ok: false, error: 'Aucun message précédent à renvoyer.' };

  // Le corps stocké = "sujet\n\nmessage" (format de la diffusion e-mail)
  const body = last.body as string;
  const sep = body.indexOf('\n\n');
  const subject = sep > 0 ? body.slice(0, sep).trim() : "L'École des Freelances";
  const message = sep > 0 ? body.slice(sep + 2).trim() : body;

  const emails = emailsOf(await recipients()); // élèves + admins (pour contrôle)
  if (!emails.length) return { ok: false, error: 'Aucun destinataire trouvé.' };

  const { sent, failed, error } = await sendBroadcastBatch(emails, subject, message);
  return {
    ok: true,
    sent,
    total: emails.length,
    warning:
      failed > 0
        ? `${failed} e-mail(s) non envoyé(s)${error ? ` — Resend: ${error}` : ''}.`
        : undefined,
  };
}

/**
 * Diagnostic : envoie UN e-mail de test à l'adresse donnée et renvoie la
 * réponse BRUTE de Resend (statut + corps) ainsi que l'adresse "from" réelle
 * utilisée en production. Aucun secret n'est exposé (jamais la clé API).
 */
export async function sendTestEmail(to: string): Promise<{ ok: boolean; info: string; id?: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, info: 'Non autorisé.' };

  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM || "L'École des Freelances <onboarding@resend.dev>";
  if (!key) return { ok: false, info: 'RESEND_API_KEY manquante côté serveur.' };

  const addr = to.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return { ok: false, info: 'Adresse e-mail invalide.' };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: addr,
        subject: "Test d'envoi — L'École des Freelances",
        html: "<p>Ceci est un e-mail de test envoyé depuis la messagerie admin. Si tu le reçois, l'envoi fonctionne ✅</p>",
      }),
    });
    const text = await res.text();
    let id: string | undefined;
    try {
      id = (JSON.parse(text) as { id?: string }).id;
    } catch {
      /* réponse non JSON */
    }
    return {
      ok: res.ok,
      id,
      info:
        `Expéditeur (from) utilisé : ${from}\n` +
        `Statut Resend : ${res.status}\n` +
        `Réponse : ${text.slice(0, 500)}`,
    };
  } catch (e) {
    return { ok: false, info: e instanceof Error ? e.message : 'Erreur réseau.' };
  }
}

/**
 * Diagnostic : envoie un test via l'API "batch" (même chemin que la diffusion)
 * et renvoie la réponse BRUTE + l'id, pour comparer avec l'envoi simple.
 */
export async function sendTestBatch(to: string): Promise<{ ok: boolean; info: string; id?: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, info: 'Non autorisé.' };
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM || "L'École des Freelances <onboarding@resend.dev>";
  if (!key) return { ok: false, info: 'RESEND_API_KEY manquante côté serveur.' };
  const addr = to.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return { ok: false, info: 'Adresse e-mail invalide.' };

  try {
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        {
          from,
          to: addr,
          subject: "Test BATCH — L'École des Freelances",
          html: "<p>Ceci est un test d'envoi GROUPÉ (batch). Si tu le reçois, l'envoi groupé fonctionne ✅</p>",
        },
      ]),
    });
    const text = await res.text();
    let id: string | undefined;
    try {
      const j = JSON.parse(text) as { data?: { id?: string }[] };
      id = j?.data?.[0]?.id;
    } catch {
      /* non JSON */
    }
    return {
      ok: res.ok,
      id,
      info: `Statut Resend (batch) : ${res.status}\nRéponse : ${text.slice(0, 500)}`,
    };
  } catch (e) {
    return { ok: false, info: e instanceof Error ? e.message : 'Erreur réseau.' };
  }
}

/**
 * Diagnostic : interroge Resend sur le statut de livraison d'un e-mail (via son id).
 * Renvoie l'événement de livraison (delivered, bounced, complained, delivery_delayed…).
 */
export async function checkEmailStatus(id: string): Promise<{ ok: boolean; info: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, info: 'Non autorisé.' };
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, info: 'RESEND_API_KEY manquante côté serveur.' };
  const clean = id.trim();
  if (!clean) return { ok: false, info: 'Aucun identifiant d’e-mail.' };

  try {
    const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(clean)}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const json = (await res.json().catch(() => null)) as
      | { last_event?: string; to?: string[] | string; from?: string; created_at?: string; message?: string }
      | null;
    if (!res.ok) {
      return { ok: false, info: `Statut ${res.status} : ${json?.message ?? 'introuvable'}` };
    }
    return {
      ok: true,
      info:
        `Destinataire : ${Array.isArray(json?.to) ? json?.to.join(', ') : json?.to ?? '-'}\n` +
        `Dernier événement : ${json?.last_event ?? 'inconnu'}\n` +
        `Envoyé le : ${json?.created_at ?? '-'}`,
    };
  } catch (e) {
    return { ok: false, info: e instanceof Error ? e.message : 'Erreur réseau.' };
  }
}

/** Supprimer une annonce plateforme. */
export async function deleteAnnouncement(id: string): Promise<{ ok: boolean; error?: string }> {
  const profile = await getCurrentProfile();
  if (!profile?.is_admin) return { ok: false, error: 'Non autorisé.' };
  const supabase = createClient();
  const { error } = await supabase.from('announcements').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/messagerie');
  return { ok: true };
}
