import { cookies } from 'next/headers';
import { PREVIEW_COOKIE } from '@/lib/space';
import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Super Coach Roméo — moteur hybride.
 *
 * MODE GRATUIT (par défaut, aucun coût, scalable à l'infini) :
 * répond depuis les données fournies par les admins — FAQ (réponses exactes)
 * puis extraits du « cerveau » (coach_knowledge, recherche plein texte
 * française dans Postgres). Question trop complexe -> redirection vers le
 * suivi hebdomadaire / les coachs.
 *
 * MODE IA COMPLET (optionnel) : si ANTHROPIC_API_KEY est configurée sur
 * Vercel, bascule automatiquement sur Claude (réponses génératives).
 */

const HISTORY_TURNS = 8;

// Tarifs par million de tokens (USD) pour le calcul du coût réel
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-opus-4-8': { input: 5, output: 25 },
};

function hasClaudeKey(): boolean {
  const k = process.env.ANTHROPIC_API_KEY;
  return !!k && !k.startsWith('a-remplir');
}

/* ------------------------- Mode gratuit (local) ------------------------- */

const FALLBACK_FULL =
  "Bonne question — mais elle mérite une **réponse personnalisée d'un humain** ! 👇\n\n" +
  "• Écris à ton chargé de suivi dans l'onglet **Suivi hebdomadaire** (réponse sous 3 à 5 jours)\n" +
  '• Ou passe par **Contacter les coachs** dans le menu\n\n' +
  'Tu peux aussi reformuler avec des mots-clés plus précis (ex. « prospection », « Comeup », « portfolio ») : je fouille dans les méthodes de Roméo.';

function normalize(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

function smalltalk(message: string, firstName: string): string | null {
  const m = normalize(message);
  if (/^(bonjour|bonsoir|salut|slt|hello|hi|coucou|cc|yo|bjr)\b/.test(m) && m.length < 30) {
    return `Salut ${firstName} 👋 Content de te voir ! Pose-moi ta question sur le freelancing ou le programme : prospection, Comeup, cours à suivre, objectif… je réponds tout de suite.`;
  }
  if (/^(merci|thanks|top|super|parfait|ok merci|d accord|daccord)\b/.test(m) && m.length < 30) {
    return `Avec plaisir 💪 Fonce, et reviens quand tu veux. **L'action bat la perfection** — c'est comme ça qu'on réussit dans le programme.`;
  }
  if (/^(ok|ca va|ça va|oui|non|d accord)\s*[!?.]*$/.test(m)) {
    return `Parfait ! Si tu as une question sur les cours, la prospection ou ton objectif, je suis là.`;
  }
  return null;
}

// Espace « formation seule » : pas de coachs ni de suivi à qui renvoyer.
const FALLBACK_FORMATION =
  "Bonne question — je n'ai pas encore de réponse précise là-dessus. 👇\n\n" +
  'Reformule avec des mots-clés plus précis (ex. « prospection », « Comeup », « portfolio ») : je fouille dans les méthodes de Roméo.\n\n' +
  'Tu peux aussi revoir le cours concerné dans **Mes cours à suivre**.';

async function localAnswer(
  supabase: ReturnType<typeof createClient>,
  message: string,
  firstName: string,
  formationOnly = false
): Promise<string> {
  const FALLBACK = formationOnly ? FALLBACK_FORMATION : FALLBACK_FULL;
  const small = smalltalk(message, firstName);
  if (small) return small;

  const [{ data: faq }, { data: knowledge }] = await Promise.all([
    supabase.rpc('search_coach_faq', { p_query: message }),
    supabase.rpc('search_coach_knowledge', { p_query: message }),
  ]);

  // 1) Réponse exacte de la FAQ si la correspondance est bonne
  const f = faq as { question: string; answer: string; rank: number } | null;
  if (f && f.rank >= 0.05) return f.answer;

  // 2) Extraits du cerveau de Roméo
  const ks = (knowledge ?? []) as { title: string; content: string }[];
  if (Array.isArray(ks) && ks.length) {
    const parts = ks.slice(0, 2).map((k) => {
      const text = k.content.length > 1200 ? k.content.slice(0, 1200).trimEnd() + '…' : k.content;
      return `**${k.title}**\n${text}`;
    });
    return (
      `Voici ce que Roméo enseigne là-dessus 👇\n\n${parts.join('\n\n')}\n\n` +
      `Si tu veux aller plus loin, regarde les cours dans **Mes cours à suivre** ou pose une question plus précise.`
    );
  }

  // 3) FAQ faible mais existante ? On la propose quand même.
  if (f) return `${f.answer}\n\n_Si ce n'était pas ta question : ${FALLBACK}_`;

  // 4) Trop complexe / hors base -> humain
  return FALLBACK;
}

/* ----------------------- Mode IA complet (Claude) ----------------------- */

const PERSONA = `Tu es « Super Coach Roméo », l'assistant IA officiel de L'École des Freelances,
entraîné sur les connaissances de Roméo Moumouni, fondateur de l'école.

Ton rôle : aider les élèves à réussir leur parcours de freelance (mindset, prospection,
Comeup, copywriting IA, création d'affiches et vidéos IA, montage vidéo, acquisition de
clients, organisation) et répondre à leurs questions sur le programme.

Ton style : celui de Roméo — direct, motivant, concret, tutoiement, phrases courtes,
exemples pratiques, zéro blabla. Tu pousses à l'action. Tu peux utiliser le gras
(**texte**) pour les points clés.

Règles :
- Réponds en français.
- Appuie-toi d'abord sur les CONNAISSANCES fournies quand elles sont pertinentes.
- Questions personnelles (paiement, accès, suivi individuel) -> onglet « Suivi
  hebdomadaire » ou « Contacter les coachs ».
- Sois honnête quand tu ne sais pas. N'invente jamais de chiffres sur l'école.`;

// Consigne ajoutée pour un élève « formation seule » (cours achetés sans accompagnement).
const FORMATION_RULES = `IMPORTANT — CET ÉLÈVE A L'ESPACE « FORMATION SEULE » : il a acheté les cours sans
l'accompagnement. Il n'a PAS accès aux onglets « Live », « Suivi hebdomadaire », « Communauté »,
« Résultats et témoignages » ni « Contacter les coachs ». Ne le renvoie JAMAIS vers ces onglets
ni vers un coach ou un chargé de suivi. Ses onglets : « Tableau de bord », « Mes cours à suivre »,
« Objectif », « Super Coach Roméo » (toi), « AI Post Maker », « Opportunités de missions hors
plateforme ». Pour une question personnelle (paiement, accès), dis-lui de répondre à l'e-mail
reçu au moment de son achat.`;

async function platformContext(supabase: ReturnType<typeof createClient>, formationOnly = false): Promise<string> {
  const [{ data: courses }, { data: modules }, { data: chapters }] = await Promise.all([
    supabase.from('courses').select('id, title, description').order('sort'),
    supabase.from('modules').select('course_id, title').order('position'),
    supabase.from('chapters').select('course_id, title').order('position'),
  ]);
  const lines: string[] = ['CATALOGUE ACTUEL DES COURS DU PROGRAMME :'];
  for (const c of courses ?? []) {
    lines.push(`\n• Cours : ${c.title}${c.description ? ` — ${String(c.description).slice(0, 200)}` : ''}`);
    const mods = (modules ?? []).filter((m) => m.course_id === c.id).map((m) => m.title);
    if (mods.length) lines.push(`  Modules : ${mods.join(' · ')}`);
    const chs = (chapters ?? []).filter((ch) => ch.course_id === c.id).map((ch) => ch.title);
    if (chs.length) lines.push(`  Chapitres : ${chs.slice(0, 30).join(' · ')}`);
  }
  if (formationOnly) {
    lines.push(
      "\nFONCTIONNEMENT DE L'ESPACE FORMATION : « Mes cours à suivre » (vidéos, quiz, commentaires), " +
        '« Objectif » (100 points de tâches), « AI Post Maker », « Opportunités de missions hors plateforme ».'
    );
    return lines.join('\n');
  }
  lines.push(
    "\nFONCTIONNEMENT DE LA PLATEFORME : « Mes cours à suivre » (vidéos, quiz, commentaires), " +
      '« Live » (coachings de groupe), « Objectif » (100 points de tâches), ' +
      '« Suivi hebdomadaire » (messagerie privée, réponse sous 3 à 5 jours), ' +
      '« Résultats et témoignages », « Communauté », « Contacter les coachs » ' +
      '(Coach Christian, Coach Tobby, Coach Mohamed, Mariane).'
  );
  return lines.join('\n');
}

/* --------------------------------- Route -------------------------------- */

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non connecté.' }, { status: 401 });

  // Accès complet OU espace « formation seule » (le Super Coach en fait partie).
  const sp = await supabase.rpc('get_my_space');
  // Filet de sécurité : si cet appel échoue, on retombe sur l'accès complet seul.
  const access = sp.error ? (await supabase.rpc('get_my_access')).data : sp.data;
  const acc = access as { active?: boolean; space?: string } | null;
  if (acc?.active !== true) {
    return NextResponse.json({ error: 'Accès inactif.' }, { status: 403 });
  }
  // (ou aperçu admin de cet espace : mêmes réponses qu'à un acheteur)
  const formationOnly = acc.space === 'formation' || cookies().get(PREVIEW_COOKIE)?.value === 'formation';

  let body: { message?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }
  const message = (body.message ?? '').trim().slice(0, 2000);
  if (!message) return NextResponse.json({ error: 'Message vide.' }, { status: 400 });

  const claude = hasClaudeKey();

  // Plafond anti-spam global (tous types de messages confondus)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { count } = await supabase
    .from('super_coach_messages')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('role', 'user')
    .gte('created_at', today.toISOString());
  if ((count ?? 0) >= 100) {
    return NextResponse.json(
      {
        error: formationOnly
          ? 'Tu as atteint la limite de messages du jour. Reviens demain.'
          : 'Tu as atteint la limite de messages du jour. Reviens demain, ou écris à ton chargé de suivi.',
      },
      { status: 429 }
    );
  }

  const { data: prof } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  const firstName = (prof?.full_name || 'champion').split(' ')[0];

  await supabase.from('super_coach_messages').insert({ user_id: user.id, role: 'user', content: message });

  /* ---- Mode gratuit ---- */
  if (!claude) {
    const answer = await localAnswer(supabase, message, firstName, formationOnly);
    await supabase.from('super_coach_messages').insert({ user_id: user.id, role: 'assistant', content: answer });
    return new Response(answer, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  /* ---- Mode IA complet (Claude) ---- */

  // Économie : salutations et questions déjà couvertes par la FAQ sont
  // répondues gratuitement, sans appel API.
  const small = smalltalk(message, firstName);
  if (small) {
    await supabase.from('super_coach_messages').insert({ user_id: user.id, role: 'assistant', content: small });
    return new Response(small, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const { data: faqHit } = await supabase.rpc('search_coach_faq', { p_query: message });
  const fh = faqHit as { answer: string; rank: number } | null;
  if (fh && fh.rank >= 0.05) {
    await supabase.from('super_coach_messages').insert({ user_id: user.id, role: 'assistant', content: fh.answer });
    return new Response(fh.answer, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  // Vraie question IA : consomme 1 question du quota (15 gratuites, puis recharge)
  const { data: quota } = await supabase.rpc('use_coach_question');
  const q = quota as { ok?: boolean; remaining?: number } | null;
  if (!q?.ok) {
    return NextResponse.json(
      {
        error: 'Tu as utilisé toutes tes questions IA.',
        type: 'quota',
      },
      { status: 402 }
    );
  }

  const [{ data: history }, { data: knowledge }, catalog] = await Promise.all([
    supabase
      .from('super_coach_messages')
      .select('role, content')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(HISTORY_TURNS),
    supabase.rpc('search_coach_knowledge', { p_query: message }),
    platformContext(supabase, formationOnly),
  ]);

  const knowledgeText = Array.isArray(knowledge) && knowledge.length
    ? 'CONNAISSANCES DE ROMÉO (extraits pertinents) :\n\n' +
      (knowledge as { title: string; content: string }[])
        .map((k) => `— ${k.title} —\n${k.content}`)
        .join('\n\n')
    : '';

  const past = (history ?? []).reverse();
  const messages: Anthropic.MessageParam[] = [
    ...past.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    { role: 'user' as const, content: message },
  ];

  const anthropic = new Anthropic();
  const encoder = new TextEncoder();
  const model = process.env.SUPER_COACH_MODEL || 'claude-opus-4-8';
  let full = '';
  let aiOk = true;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let costUsd: number | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const claudeStream = anthropic.messages.stream({
          model,
          max_tokens: 1500,
          system: [
            { type: 'text', text: PERSONA, cache_control: { type: 'ephemeral' } },
            {
              type: 'text',
              text:
                (formationOnly ? `${FORMATION_RULES}\n\n` : '') +
                catalog +
                (knowledgeText ? `\n\n${knowledgeText}` : ''),
            },
          ],
          messages,
        });
        for await (const event of claudeStream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            full += event.delta.text;
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        const final = await claudeStream.finalMessage();
        // Consommation réelle -> coût exact (visible dans Admin > Super Coach > Statistiques)
        const u = final.usage;
        inputTokens =
          (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        outputTokens = u.output_tokens ?? 0;
        const price = PRICES[model] ?? PRICES['claude-opus-4-8'];
        const effectiveInput =
          (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
        costUsd = (effectiveInput * price.input + outputTokens * price.output) / 1_000_000;
        if (final.stop_reason === 'refusal' && !full) {
          const msg = 'Je ne peux pas répondre à cette question. Pose-moi une question sur le freelancing ou le programme !';
          full = msg;
          controller.enqueue(encoder.encode(msg));
        }
      } catch {
        if (full) {
          const msg = '\n\n[Connexion interrompue — repose ta question.]';
          full += msg;
          controller.enqueue(encoder.encode(msg));
        } else {
          // Crédit API épuisé ou panne : repli gratuit + question remboursée
          aiOk = false;
          await supabase.rpc('refund_coach_question');
          const fb = await localAnswer(supabase, message, firstName);
          full = fb;
          controller.enqueue(encoder.encode(fb));
        }
      } finally {
        if (full.trim()) {
          await supabase.from('super_coach_messages').insert({
            user_id: user.id,
            role: 'assistant',
            content: full.trim(),
            ai: aiOk,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cost_usd: costUsd,
          });
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Questions-Remaining': String(q.remaining ?? 0),
    },
  });
}
