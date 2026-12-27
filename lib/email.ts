// Envoi d'e-mails transactionnels via Resend (https://resend.com).
// Si RESEND_API_KEY n'est pas configurée, on ne fait rien (aucune erreur).

const SITE_URL = 'https://www.lecoledesfreelances.com';

function fromAddress(): string {
  return process.env.RESEND_FROM || "L'École des Freelances <onboarding@resend.dev>";
}

/**
 * Envoi d'un e-mail. `scheduledAt` (ISO 8601) confie la livraison à Resend pour
 * plus tard : utile pour préparer un envoi maintenant et le faire arriver à une
 * heure choisie (ex. 9 h au Bénin).
 */
/** Envoi détaillé : renvoie la raison exacte en cas d'échec (support, audit). */
export async function sendDetailed(
  to: string,
  subject: string,
  html: string,
  scheduledAt?: string
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY manquante' };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromAddress(),
        to,
        subject,
        html,
        ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
      }),
    });
    if (res.ok) {
      const j = (await res.json().catch(() => null)) as { id?: string } | null;
      return { ok: true, id: j?.id };
    }
    const j = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
    return { ok: false, error: `${res.status} ${j?.name ?? ''} ${j?.message ?? ''}`.trim() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'réseau' };
  }
}

async function send(to: string, subject: string, html: string, scheduledAt?: string): Promise<boolean> {
  return (await sendDetailed(to, subject, html, scheduledAt)).ok;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Construit le HTML d'un e-mail de diffusion (message libre écrit par l'admin). */
function broadcastHtml(subject: string, message: string): string {
  const safeBody = escapeHtml(message).replace(/\n/g, '<br/>');
  return confirmTemplate(escapeHtml(subject), safeBody, 'Se connecter sur la plateforme →', SITE_URL);
}

/**
 * Diffusion e-mail à un élève (message libre écrit par l'admin).
 * Le corps est du texte simple : on échappe le HTML et on garde les sauts de ligne.
 */
export async function sendBroadcastEmail(to: string, subject: string, message: string): Promise<boolean> {
  return send(to, subject, broadcastHtml(subject, message));
}

/**
 * Diffusion e-mail à TOUS les élèves via l'API "batch" de Resend
 * (jusqu'à 100 destinataires par requête) → rapide et sans dépasser la limite
 * de débit (2 req/s). Renvoie le nombre envoyés / échoués + la 1re erreur utile.
 */
export async function sendBroadcastBatch(
  recipients: string[],
  subject: string,
  message: string,
  htmlOverride?: string
): Promise<{ sent: number; failed: number; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: 0, failed: recipients.length, error: 'RESEND_API_KEY manquante' };

  const html = htmlOverride ?? broadcastHtml(subject, message);
  const from = fromAddress();
  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;
  const CHUNK = 100; // limite de l'API batch Resend

  for (let i = 0; i < recipients.length; i += CHUNK) {
    const slice = recipients.slice(i, i + CHUNK);
    try {
      const res = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(slice.map((to) => ({ from, to, subject, html }))),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
        const n = Array.isArray(json?.data) ? json!.data!.length : slice.length;
        sent += n;
        failed += slice.length - n;
      } else {
        failed += slice.length;
        if (!firstError) {
          const j = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
          firstError = `${res.status} ${j?.message ?? j?.name ?? ''}`.trim();
        }
      }
    } catch (e) {
      failed += slice.length;
      if (!firstError) firstError = e instanceof Error ? e.message : 'erreur réseau';
    }
    // Petit répit entre deux lots pour rester sous la limite de débit
    if (i + CHUNK < recipients.length) await new Promise((r) => setTimeout(r, 600));
  }
  return { sent, failed, error: firstError };
}

/** E-mail de confirmation d'inscription + bouton « Rejoindre la plateforme ». */
export async function sendWelcomeEmail(to: string): Promise<boolean> {
  return (await sendWelcomeEmailDetailed(to)).ok;
}
export async function sendWelcomeEmailDetailed(to: string): Promise<{ ok: boolean; error?: string }> {
  const subject = "Votre inscription à L'École des Freelances est confirmée ✅";
  const html = `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;overflow:hidden;">
      <div style="padding:28px 28px 8px;">
        <div style="font-size:17px;font-weight:700;">L'École des Freelances</div>
      </div>
      <div style="padding:8px 28px 28px;">
        <h1 style="font-size:20px;font-weight:700;margin:12px 0 8px;">Bienvenue 🎉 Ton accès est confirmé</h1>
        <p style="font-size:14px;line-height:1.6;color:#4a4a4a;margin:0 0 14px;">
          Ton paiement a bien été reçu et ton accès à <b>L'École des Freelances</b> est activé.
          Il ne te reste plus qu'une étape&nbsp;: <b>créer ton compte</b> pour entrer dans le programme.
        </p>
        <div style="background:#f7f7f5;border-radius:12px;padding:14px 16px;margin:16px 0;">
          <p style="font-size:13px;line-height:1.6;color:#1d1d1f;margin:0;">
            👉 Crée ton compte avec <b>l'adresse e-mail que tu as utilisée pour payer</b> (celle-ci).<br/>
            🔒 <b>Note et conserve bien ton mot de passe</b> — tu en auras besoin à chaque connexion.
          </p>
        </div>
        <div style="text-align:center;margin:26px 0 10px;">
          <a href="${SITE_URL}" style="display:inline-block;background:#1d1d1f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:12px;">
            Rejoindre la plateforme →
          </a>
        </div>
        <p style="font-size:12px;line-height:1.6;color:#8a8a8a;text-align:center;margin:14px 0 0;">
          Si tu as déjà créé ton compte, ce bouton t'amènera directement à ton tableau de bord.
        </p>
      </div>
    </div>
    <p style="max-width:520px;margin:14px auto 0;font-size:11px;color:#a0a0a0;text-align:center;">
      L'École des Freelances — tu reçois cet e-mail car un accès a été activé pour cette adresse.
    </p>
  </div>`;
  return sendDetailed(to, subject, html);
}

/**
 * Bienvenue dans l'espace « formation seule » (cours sans accompagnement) :
 * la personne crée son compte sur SA page de connexion, /mes-cours.
 */
export async function sendFormationWelcomeEmail(
  to: string,
  aUnCompte = false
): Promise<{ ok: boolean; error?: string }> {
  const body = aUnCompte
    ? `Ton paiement a bien été reçu et ton accès à <b>la formation</b> est activé.<br/><br/>
       Tu as déjà un compte avec cette adresse : connecte-toi avec <b>ton adresse e-mail</b> et
       <b>ton mot de passe habituel</b> pour retrouver tes cours.`
    : `Ton paiement a bien été reçu et ton accès à <b>la formation</b> est activé.<br/><br/>
       Il ne te reste qu'une étape : <b>créer ton compte</b>.<br/><br/>
       1. Clique sur le bouton ci-dessous.<br/>
       2. Saisis <b>cette adresse e-mail</b> (celle que tu as utilisée pour payer) et choisis un mot de passe.<br/>
       3. Clique sur « Créer mon compte ».<br/><br/>
       🔒 <b>Note et conserve bien ton mot de passe</b> : tu en auras besoin à chaque connexion.<br/><br/>
       Tu y trouveras tous les cours en vidéo, ton tableau de bord, ton objectif, le Super Coach Roméo,
       AI Post Maker et les opportunités de missions.`;
  return sendDetailed(
    to,
    'Ton accès à la formation de L’École des Freelances est confirmé ✅',
    confirmTemplate(
      'Bienvenue 🎉 Ta formation t’attend',
      body,
      aUnCompte ? 'Me connecter →' : 'Créer mon compte →',
      `${SITE_URL}/mes-cours`
    )
  );
}

/** Gabarit commun aux e-mails de confirmation de paiement (marque École). */
function confirmTemplate(title: string, body: string, ctaLabel: string, ctaHref: string): string {
  return `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;overflow:hidden;">
      <div style="padding:28px 28px 8px;"><div style="font-size:17px;font-weight:700;">L'École des Freelances</div></div>
      <div style="padding:8px 28px 28px;">
        <h1 style="font-size:20px;font-weight:700;margin:12px 0 8px;">${title}</h1>
        <p style="font-size:14px;line-height:1.6;color:#4a4a4a;margin:0 0 14px;">${body}</p>
        <div style="text-align:center;margin:26px 0 10px;">
          <a href="${ctaHref}" style="display:inline-block;background:#1d1d1f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:12px;">${ctaLabel}</a>
        </div>
      </div>
    </div>
    <p style="max-width:520px;margin:14px auto 0;font-size:11px;color:#a0a0a0;text-align:center;">L'École des Freelances — confirmation de paiement.</p>
  </div>`;
}

/** Confirmation d'une recharge de questions Super Coach (paiement 1 500 FCFA). */
export async function sendCoachRechargeEmail(to: string, remaining: number): Promise<boolean> {
  const subject = 'Ton paiement est confirmé — +15 questions Super Coach ✅';
  const body =
    `Ton paiement a bien été reçu. <b>15 questions</b> ont été ajoutées à ton Super Coach Roméo. ` +
    `Il te reste maintenant <b>${remaining} question${remaining > 1 ? 's' : ''}</b>. Fonce, pose tes questions et avance dans ton projet 💪`;
  return send(to, subject, confirmTemplate('Recharge confirmée 🎉', body, 'Ouvrir le Super Coach →', `${SITE_URL}/super-coach`));
}

/** Confirmation de l'abonnement AI Post Maker (paiement 15 000 FCFA / mois). */
export async function sendPostMakerEmail(to: string, validUntil: string | null): Promise<boolean> {
  const until = validUntil
    ? new Date(validUntil).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  const subject = 'Ton abonnement AI Post Maker est activé ✅';
  const body =
    `Ton paiement a bien été reçu et ton accès à <b>AI Post Maker</b> est activé` +
    `${until ? ` <b>jusqu'au ${until}</b>` : ''}. ` +
    `Génère des posts et des messages de prospection à volonté, directement depuis ton espace 🚀`;
  return send(to, subject, confirmTemplate('Abonnement activé 🎉', body, 'Ouvrir AI Post Maker →', `${SITE_URL}/ai-post-maker`));
}

/**
 * Relance des acheteurs qui ont payé mais n'ont JAMAIS créé leur compte.
 * On leur rappelle que leur accès est bien actif et on leur redonne le chemin
 * exact : créer son compte avec l'adresse utilisée pour payer.
 */
export async function sendAccessReminderEmail(
  to: string,
  nom?: string | null,
  scheduledAt?: string
): Promise<boolean> {
  const prenom = (nom ?? '').trim().split(/\s+/)[0] ?? '';
  const bonjour = prenom ? `Bonjour ${escapeHtml(prenom)},` : 'Bonjour,';
  const subject = 'Ton accès t’attend — tu n’as pas encore créé ton compte 👀';
  const html = `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;overflow:hidden;">
      <div style="padding:28px 28px 8px;">
        <div style="font-size:17px;font-weight:700;">L'École des Freelances</div>
      </div>
      <div style="padding:8px 28px 28px;">
        <h1 style="font-size:20px;font-weight:700;margin:12px 0 8px;">Ton accès est actif, mais ton compte n'existe pas encore</h1>
        <p style="font-size:14px;line-height:1.6;color:#4a4a4a;margin:0 0 14px;">
          ${bonjour}<br/><br/>
          Ton paiement pour rejoindre <b>L'École des Freelances</b> a bien été reçu et
          <b>ton accès est activé</b>. Mais on voit que tu ne t'es pas encore connecté(e)
          à la plateforme depuis ton achat.
        </p>
        <div style="background:#f7f7f5;border-radius:12px;padding:14px 16px;margin:16px 0;">
          <p style="font-size:13px;line-height:1.7;color:#1d1d1f;margin:0;">
            <b>Ce qu'il te reste à faire (2 minutes) :</b><br/>
            1️⃣ Clique sur le bouton ci-dessous<br/>
            2️⃣ Crée ton compte avec <b>cette adresse e-mail exactement</b> : ${escapeHtml(to)}<br/>
            3️⃣ Choisis un mot de passe et <b>note-le bien</b><br/><br/>
            🔒 Ton accès s'ouvre automatiquement dès la création du compte.
          </p>
        </div>
        <div style="text-align:center;margin:26px 0 10px;">
          <a href="${SITE_URL}/inscription" style="display:inline-block;background:#1d1d1f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:12px;">
            Créer mon compte maintenant →
          </a>
        </div>
        <p style="font-size:12px;line-height:1.6;color:#8a8a8a;text-align:center;margin:14px 0 0;">
          Tu as déjà un compte ? <a href="${SITE_URL}/connexion" style="color:#4a4a4a;">Connecte-toi ici</a>.<br/>
          Un souci pour entrer ? Réponds simplement à cet e-mail, on s'occupe de toi.
        </p>
      </div>
    </div>
    <p style="max-width:520px;margin:14px auto 0;font-size:11px;color:#a0a0a0;text-align:center;">
      L'École des Freelances — tu reçois cet e-mail car un accès a été activé pour cette adresse.
    </p>
  </div>`;
  return send(to, subject, html, scheduledAt);
}

export type SuspectAddress = {
  adresse_actuelle: string;
  client: string;
  whatsapp: string;
  a_un_compte: boolean;
  correction_proposee: string;
  deja_utilisee: boolean;
};

/**
 * Rapport du lundi envoyé au fondateur : qui a été relancé, et surtout les
 * adresses qui ressemblent à une faute de frappe — avec le WhatsApp du client
 * pour trancher en quelques secondes. Aucune correction n'est faite tout seul.
 */
export type EmailFix = {
  ancienne: string;
  nouvelle: string;
  client: string;
  whatsapp: string;
  avait_un_compte: boolean;
  notifie: boolean;
};

export async function sendWeeklyAccessReport(
  to: string,
  relances: number,
  suspects: SuspectAddress[],
  corriges: EmailFix[] = []
): Promise<boolean> {
  const lignes = suspects
    .map((s) => {
      const wa = s.whatsapp
        ? `<a href="https://wa.me/${s.whatsapp}" style="color:#1d1d1f;font-weight:600;">WhatsApp →</a>`
        : '<span style="color:#a0a0a0;">pas de numéro</span>';
      const etat = s.a_un_compte
        ? '<span style="color:#b45309;">a un compte (ne reçoit aucun e-mail)</span>'
        : '<span style="color:#c2410c;">aucun compte créé</span>';
      const conflit = s.deja_utilisee
        ? '<br/><b style="color:#dc2626;">⚠ l’adresse corrigée est déjà prise — vérifier avant de toucher</b>'
        : '';
      return `<tr><td style="padding:12px 0;border-bottom:1px solid #ececeb;font-size:13px;line-height:1.6;">
        <b>${escapeHtml(s.client || s.adresse_actuelle)}</b> · ${wa}<br/>
        Saisi : <code style="background:#f7f7f5;padding:2px 5px;border-radius:4px;">${escapeHtml(s.adresse_actuelle)}</code><br/>
        Sans doute : <code style="background:#ecfdf5;padding:2px 5px;border-radius:4px;">${escapeHtml(s.correction_proposee)}</code><br/>
        ${etat}${conflit}
      </td></tr>`;
    })
    .join('');

  // Ce qui a été CORRIGÉ automatiquement (fait, pas à faire)
  const lignesFix = corriges
    .map((f) => {
      const wa = f.whatsapp
        ? ` · <a href="https://wa.me/${f.whatsapp}" style="color:#1d1d1f;font-weight:600;">WhatsApp →</a>`
        : '';
      const suite = f.avait_un_compte
        ? 'compte basculé, prévenu(e) à la nouvelle adresse (mot de passe inchangé)'
        : 'accès envoyé à la nouvelle adresse';
      return `<tr><td style="padding:10px 0;border-bottom:1px solid #ececeb;font-size:13px;line-height:1.6;">
        <b>${escapeHtml(f.client || f.nouvelle)}</b>${wa}<br/>
        <code style="background:#fef2f2;padding:2px 5px;border-radius:4px;text-decoration:line-through;">${escapeHtml(f.ancienne)}</code>
        → <code style="background:#ecfdf5;padding:2px 5px;border-radius:4px;">${escapeHtml(f.nouvelle)}</code><br/>
        <span style="color:#047857;">✅ ${suite}${f.notifie ? '' : ' — <b style="color:#dc2626">e-mail non parti, à relancer</b>'}</span>
      </td></tr>`;
    })
    .join('');
  const blocFix = corriges.length
    ? `<h2 style="font-size:15px;font-weight:700;margin:26px 0 6px;">✅ ${corriges.length} adresse(s) corrigée(s) automatiquement</h2>
       <p style="font-size:13px;color:#6a6a6a;margin:0 0 8px;">C'est fait. Rien à faire de ton côté.</p>
       <table style="width:100%;border-collapse:collapse;">${lignesFix}</table>`
    : '';

  // Ce qui n'a PAS pu être corrigé tout seul (adresse corrigée déjà prise)
  const bloc = suspects.length
    ? `<h2 style="font-size:15px;font-weight:700;margin:26px 0 6px;">⚠️ ${suspects.length} cas à trancher toi-même</h2>
       <p style="font-size:13px;color:#6a6a6a;margin:0 0 8px;">L'adresse corrigée existe déjà chez quelqu'un : je n'ai pas touché, pour ne pas fusionner deux comptes à l'aveugle.</p>
       <table style="width:100%;border-collapse:collapse;">${lignes}</table>`
    : corriges.length
    ? ''
    : `<p style="font-size:13px;color:#6a6a6a;margin:22px 0 0;">✅ Aucune adresse mal saisie cette semaine.</p>`;

  const html = `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;padding:28px;">
      <div style="font-size:17px;font-weight:700;">L'École des Freelances</div>
      <h1 style="font-size:20px;font-weight:700;margin:14px 0 8px;">Rapport d'accès du lundi</h1>
      <p style="font-size:14px;line-height:1.6;color:#4a4a4a;margin:0;">
        <b>${relances}</b> personne(s) qui avaient payé sans jamais créer leur compte viennent
        d'être relancées automatiquement.
      </p>
      ${blocFix}
      ${bloc}
      <div style="text-align:center;margin:28px 0 4px;">
        <a href="${SITE_URL}/admin/utilisateurs" style="display:inline-block;background:#1d1d1f;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 24px;border-radius:12px;">Ouvrir l'espace admin →</a>
      </div>
    </div>
  </div>`;
  return send(to, `Accès — rapport du lundi : ${relances} relance(s), ${corriges.length} adresse(s) corrigée(s)${suspects.length ? `, ${suspects.length} à trancher` : ''}`, html);
}

/**
 * Adresse corrigée automatiquement : on prévient la personne à sa NOUVELLE
 * adresse (la seule qui reçoit du courrier) que son identifiant de connexion
 * a changé. Le mot de passe est inchangé.
 */
export async function sendEmailCorrectedNotice(
  nouvelle: string,
  ancienne: string,
  nom?: string | null,
  avaitUnCompte = true
): Promise<boolean> {
  const prenom = (nom ?? '').trim().split(/\s+/)[0] ?? '';
  const bonjour = prenom ? `Bonjour ${escapeHtml(prenom)},` : 'Bonjour,';
  const subject = avaitUnCompte
    ? 'Ton adresse e-mail a été corrigée — voici ton nouvel identifiant'
    : 'Ton accès est prêt — ton adresse a été corrigée';
  const corps = avaitUnCompte
    ? `Lors de ton paiement, ton adresse avait été saisie <b>${escapeHtml(ancienne)}</b> — une petite faute de frappe qui t'empêchait de recevoir nos e-mails.<br/><br/>
       Nous l'avons corrigée en <b>${escapeHtml(nouvelle)}</b>.<br/><br/>
       <b>À partir de maintenant, connecte-toi avec cette adresse.</b> Ton mot de passe ne change pas, et tout ce que tu as fait sur la plateforme est conservé.`
    : `Lors de ton paiement, ton adresse avait été saisie <b>${escapeHtml(ancienne)}</b> — une petite faute de frappe.<br/><br/>
       Nous l'avons corrigée en <b>${escapeHtml(nouvelle)}</b> et ton accès est actif.<br/><br/>
       <b>Crée ton compte avec cette adresse exactement</b>, choisis un mot de passe, et tu entres directement dans le programme.`;
  const cta = avaitUnCompte ? 'Me connecter →' : 'Créer mon compte →';
  const href = avaitUnCompte ? `${SITE_URL}/connexion` : `${SITE_URL}/inscription`;
  return send(nouvelle, subject, confirmTemplate(
    avaitUnCompte ? 'Ton identifiant de connexion a changé' : 'Ton accès t’attend',
    `${bonjour}<br/><br/>${corps}`, cta, href));
}

/**
 * Support IA : la personne a payé ET a déjà un compte — on lui rappelle simplement
 * comment entrer (l'adresse exacte de son compte). Le mot de passe ne transite jamais.
 */
export async function sendLoginReminderEmail(to: string): Promise<boolean> {
  return (await sendLoginReminderEmailDetailed(to)).ok;
}
export async function sendLoginReminderEmailDetailed(to: string): Promise<{ ok: boolean; error?: string }> {
  const body = `Bonne nouvelle : ton paiement est bien enregistré et <b>ton compte existe déjà</b> avec cette adresse.<br/><br/>
    Pour entrer, connecte-toi avec <b>${escapeHtml(to)}</b> et le mot de passe que tu as choisi à l'inscription.<br/><br/>
    Si tu ne te souviens plus de ton mot de passe, réponds simplement à cet e-mail : l'équipe te le réinitialise.`;
  return sendDetailed(to, 'Ton accès à L’École des Freelances — comment te connecter', confirmTemplate('Ton compte t’attend ✅', body, 'Me connecter →', `${SITE_URL}/connexion`));
}

/**
 * Rappel d'accès envoyé à la main : la personne a payé mais dit ne pas avoir
 * reçu ses accès malgré nos e-mails. Deux cas : son compte existe déjà (elle doit
 * se connecter) ou pas encore (elle doit le créer avec cette adresse exacte).
 */
export async function sendAccessHelpEmail(
  to: string,
  prenom: string,
  aUnCompte: boolean
): Promise<{ ok: boolean; error?: string }> {
  const bonjour = prenom ? `Bonjour ${escapeHtml(prenom.split(/\s+/)[0])},` : 'Bonjour,';
  const intro = `${bonjour}<br/><br/>
    Il semble que tu n'aies toujours pas réussi à entrer dans le programme malgré nos précédents e-mails.
    Si tu reçois celui-ci, bonne nouvelle : <b>ton paiement est bien enregistré et ton accès est actif</b>.<br/><br/>`;
  const etapes = aUnCompte
    ? `<b>Ton compte existe déjà</b> avec cette adresse. Pour entrer :<br/><br/>
       1. Clique sur le bouton ci-dessous.<br/>
       2. Saisis ton adresse <b>${escapeHtml(to)}</b>.<br/>
       3. Saisis le mot de passe que tu as choisi en créant ton compte.<br/><br/>
       Mot de passe oublié ? Réponds simplement à cet e-mail : l'équipe te le réinitialise.`
    : `Il te reste une seule étape, créer ton compte :<br/><br/>
       1. Clique sur le bouton ci-dessous.<br/>
       2. Inscris-toi avec cette adresse exactement : <b>${escapeHtml(to)}</b>.<br/>
       3. Choisis un mot de passe : tu entres directement dans le programme.<br/><br/>
       Un souci ? Réponds simplement à cet e-mail, l'équipe te débloque.`;
  return sendDetailed(
    to,
    'Tes accès à L’École des Freelances — voici comment entrer',
    confirmTemplate(
      'Ton accès t’attend ✅',
      intro + etapes,
      aUnCompte ? 'Me connecter →' : 'Créer mon compte →',
      `${SITE_URL}/${aUnCompte ? 'connexion' : 'inscription'}`
    )
  );
}

/**
 * Relance « panier non finalisé » : la personne a rempli notre formulaire mais
 * le paiement n'est jamais arrivé. Chariow ne nous signale que les ventes
 * RÉUSSIES : impossible de savoir si elle a abandonné ou si le paiement a
 * échoué. Le message couvre donc honnêtement les deux cas.
 */
export async function sendCartRelanceEmail(
  to: string,
  prenom: string,
  plan: string
): Promise<{ ok: boolean; error?: string }> {
  const lien = `${SITE_URL}/paiement`;
  // '3x' = anciens paniers du même produit, passé en 2 fois le 23 déc. 2026.
  const offre =
    plan === '2x' || plan === '3x' ? 'en deux fois (50.000 FCFA la tranche)' : 'en une fois (98.000 FCFA)';
  const bonjour = prenom ? `${escapeHtml(prenom.split(/\s+/)[0])},` : 'Bonjour,';
  const html = `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;overflow:hidden;">
      <div style="padding:28px 28px 8px;"><div style="font-size:17px;font-weight:700;">L'École des Freelances</div></div>
      <div style="padding:8px 28px 28px;">
        <h1 style="font-size:20px;font-weight:700;margin:12px 0 8px;">Ton paiement n'est pas allé au bout 🤔</h1>
        <p style="font-size:14px;line-height:1.7;color:#4a4a4a;margin:0 0 14px;">
          ${bonjour}<br/><br/>
          Tu as commencé à rejoindre L'École des Freelances ${escapeHtml(offre)}, mais le paiement
          n'est jamais arrivé jusqu'à nous. Soit tu as préféré réfléchir, soit — et ça arrive souvent —
          <b>la transaction a échoué en cours de route</b>.
        </p>
        <div style="background:#f7f7f5;border-radius:12px;padding:14px 16px;margin:16px 0;">
          <p style="font-size:13px;line-height:1.7;color:#1d1d1f;margin:0;">
            <b>Si le paiement a échoué, réessaie : ça passe presque toujours au 2ᵉ essai.</b><br/><br/>
            Notre page accepte <b>Mobile Money, Moov, Flooz, Orange Money, Wave, la carte bancaire</b> —
            depuis la quasi-totalité des pays. Si un moyen de paiement bloque, essaie simplement l'autre.
          </p>
        </div>
        <p style="font-size:14px;line-height:1.7;color:#4a4a4a;margin:0 0 14px;">
          Et si tu hésitais encore : chaque semaine, des élèves signent leurs premiers clients grâce à
          ce qu'ils apprennent ici. La seule différence entre eux et toi aujourd'hui, c'est qu'ils sont
          allés au bout de cette page. Ta place t'attend.
        </p>
        <div style="text-align:center;margin:26px 0 10px;">
          <a href="${lien}" style="display:inline-block;background:#2f7bdc;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:12px;">
            Réessayer maintenant →
          </a>
        </div>
      </div>
    </div>
    <p style="max-width:520px;margin:14px auto 0;font-size:11px;color:#a0a0a0;text-align:center;">
      Tu reçois cet e-mail car tu as commencé une inscription à L'École des Freelances.
    </p>
  </div>`;
  return sendDetailed(to, `${prenom ? prenom.split(/\s+/)[0] + ', t' : 'T'}a place t'attend — ton paiement n'est pas passé`, html);
}

/** Place offerte : un élève « paiement en une fois » offre l'accès à un proche. */
export async function sendGiftAccessEmail(
  to: string,
  giverName: string
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const prenom = giverName.trim() ? giverName.trim().split(/\s+/)[0] : 'Un élève de l’école';
  const qui = escapeHtml(prenom);
  const body = `<b>${qui}</b> vient de t'offrir sa place à <b>L'École des Freelances</b>, le programme
    d'accompagnement pour devenir freelance IA. Ton accès est <b>activé, à vie, gratuitement</b>.<br/><br/>
    Il ne te reste qu'une étape : <b>crée ton compte avec cette adresse exactement</b>
    (<b>${escapeHtml(to)}</b>), choisis un mot de passe, et tu entres directement dans le programme.<br/><br/>
    Adresse du site : <b>lecoledesfreelances.com/inscription</b>`;
  return sendDetailed(
    to,
    `🎁 ${prenom} t'offre l'accès à L'École des Freelances`,
    confirmTemplate('Une place t’est offerte 🎁', body, 'Créer mon compte →', `${SITE_URL}/inscription`)
  );
}

/** Code de vérification envoyé à l'invité avant le don d'une place offerte. */
export async function sendGiftCodeEmail(
  to: string,
  giverName: string,
  code: string
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const prenom = giverName.trim() ? giverName.trim().split(/\s+/)[0] : 'Un élève de l’école';
  const qui = escapeHtml(prenom);
  const body = `<b>${qui}</b> veut t'offrir sa place à <b>L'École des Freelances</b>, avec un accès à vie et gratuit.<br/><br/>
    Pour confirmer que cette adresse est bien la tienne, donne-lui ce code :<br/><br/>
    <span style="display:inline-block;font-size:30px;font-weight:800;letter-spacing:8px;color:#1d1d1f;background:#f2f2f0;border-radius:12px;padding:12px 18px;">${code}</span><br/><br/>
    Le code est valable 30 minutes. Dès que ${qui} l'a saisi, tu reçois un e-mail pour créer ton compte.`;
  return sendDetailed(
    to,
    `Ton code : ${code} · ${prenom} t'offre sa place`,
    confirmTemplate('Ton code de vérification', body, 'Découvrir l’école →', SITE_URL)
  );
}

/** Statut de livraison d'un e-mail Resend (delivered, bounced…). null si inconnu. */
export async function emailDeliveryStatus(id: string): Promise<string | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !id) return null;
  try {
    const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { last_event?: string } | null;
    return j?.last_event ?? null;
  } catch {
    return null;
  }
}

/** Rapport hebdo « profils entrants » (super admin) : chiffres, analyse IA, réponses. */
export async function sendProfilsReport(
  to: string,
  r: {
    days: number;
    answers: { motivation: string; situation: string; situation_autre: string | null; full_name?: string | null; email?: string | null; created_at: string }[];
    repartition: { label: string; n: number; pct: number }[];
    analyse: string | null;
  }
): Promise<boolean> {
  const situ = (a: { situation: string; situation_autre: string | null }) =>
    a.situation === 'autre' && a.situation_autre ? `Autre : ${a.situation_autre}` :
    ({ salarie: 'Salarié(e)', sans_emploi: 'Sans emploi', petit_job: 'Petit job', freelance: 'Freelance', autre: 'Autre' } as Record<string, string>)[a.situation] ?? a.situation;
  const bars = r.repartition
    .map((x) => `<tr><td style="padding:4px 8px 4px 0;font-size:13px;">${escapeHtml(x.label)}</td><td style="padding:4px 0;font-size:13px;text-align:right;"><b>${x.n}</b> · ${x.pct} %</td></tr>`)
    .join('');
  const analyseHtml = r.analyse
    ? r.analyse.split(/\n\s*\n/).map((p) => `<p style="font-size:13px;line-height:1.6;color:#2a2a2a;margin:0 0 10px;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('')
    : '<p style="font-size:13px;color:#777;">Pas d’analyse (aucune réponse ou IA indisponible).</p>';
  const lignes = r.answers
    .slice(0, 150)
    .map(
      (a) => `<div style="padding:10px 0;border-top:1px solid #eee;">
        <div style="font-size:12px;color:#777;">${escapeHtml(a.full_name || a.email || '')} · ${escapeHtml(situ(a))} · ${new Date(a.created_at).toLocaleDateString('fr-FR')}</div>
        <div style="font-size:13px;color:#1d1d1f;margin-top:3px;">${escapeHtml(a.motivation).replace(/\n/g, '<br/>')}</div>
      </div>`
    )
    .join('');
  const body = `<b>${r.answers.length}</b> nouveau(x) profil(s) renseigné(s) sur les ${r.days} derniers jours.<br/><br/>
    <b>Situation actuelle</b><table style="border-collapse:collapse;margin:6px 0 16px;">${bars}</table>
    <b>Analyse</b><div style="margin:6px 0 16px;">${analyseHtml}</div>
    <b>Les réponses</b>${lignes || '<p style="font-size:13px;color:#777;">Aucune réponse cette semaine.</p>'}
    ${r.answers.length > 150 ? `<p style="font-size:12px;color:#777;">… et ${r.answers.length - 150} autres dans l’onglet admin.</p>` : ''}`;
  return send(
    to,
    `Profils entrants — ${r.answers.length} nouveau(x) cette semaine`,
    confirmTemplate('Rapport des profils entrants', body, 'Ouvrir l’onglet Profils entrants →', `${SITE_URL}/admin/profils`)
  );
}

// ───────────────────────── Séquence d'accueil des nouveaux élèves ─────────────────────────

/** Gabarit « lettre » : ton personnel, signé Roméo. */
function accueilTemplate(title: string, bodyHtml: string, ctaLabel: string, ctaHref: string, footHtml = ''): string {
  return `
  <div style="margin:0;padding:24px;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
    <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #ececeb;border-radius:16px;overflow:hidden;">
      <div style="padding:28px 28px 8px;"><div style="font-size:17px;font-weight:700;">L'École des Freelances</div></div>
      <div style="padding:8px 28px 28px;font-size:14px;line-height:1.7;color:#3a3a3a;">
        <h1 style="font-size:21px;line-height:1.3;font-weight:700;margin:12px 0 14px;color:#1d1d1f;">${title}</h1>
        ${bodyHtml}
        <div style="text-align:center;margin:26px 0 14px;">
          <a href="${ctaHref}" style="display:inline-block;background:#1d1d1f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:12px;">${ctaLabel}</a>
        </div>
        ${footHtml}
        <p style="margin:22px 0 0;">À très vite sur la plateforme,<br/><b>Roméo</b><br/><span style="color:#8a8a8a;font-size:12px;">Fondateur de L'École des Freelances</span></p>
      </div>
    </div>
    <p style="max-width:540px;margin:14px auto 0;font-size:11px;color:#a0a0a0;text-align:center;">L'École des Freelances · tu reçois cet e-mail car tu as rejoint l'incubateur.</p>
  </div>`;
}

const encadre = (html: string) =>
  `<div style="background:#f7f7f5;border-radius:12px;padding:14px 16px;margin:16px 0;font-size:13px;line-height:1.75;color:#1d1d1f;">${html}</div>`;

/**
 * 5 minutes après l'achat. Deux versions :
 * - déjà connecté → on le félicite et on lui montre par où commencer ;
 * - pas encore de compte → on lui redonne le lien et la marche à suivre.
 */
export async function sendSuiviAchatEmail(
  to: string,
  prenom: string,
  connecte: boolean,
  scheduledAt?: string
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const p = prenom.trim() ? escapeHtml(prenom.trim()) : '';
  const salut = p ? `Hello ${p},` : 'Hello,';

  if (connecte) {
    const body = `
      <p style="margin:0 0 12px;">${salut}</p>
      <p style="margin:0 0 12px;">Je voulais juste m'assurer que tout s'est bien passé. Je vois que tu es déjà connecté(e) à la plateforme : bravo, tu as fait le premier pas, et c'est souvent le plus difficile.</p>
      <p style="margin:0 0 12px;">Laisse-moi te dire une chose : <b>tu viens de faire le meilleur achat de ta vie.</b> Dans les semaines qui viennent, tu vas apprendre énormément, gagner en confiance, décrocher tes premiers clients et commencer à gagner de l'argent avec tes nouvelles compétences. Beaucoup d'élèves sont passés exactement là où tu es aujourd'hui.</p>
      ${encadre(`<b>Par où commencer, dès maintenant :</b><br/>
        1️⃣ Ouvre <b>Mes cours à suivre</b> et lance la première vidéo<br/>
        2️⃣ Fais les <b>exercices</b> directement sur la plateforme, c'est là que tout se joue<br/>
        3️⃣ Regarde dans <b>Live &amp; Replay</b> les prochains coachings en direct<br/>
        4️⃣ Présente-toi dans la <b>Communauté</b>, les autres élèves t'attendent`)}
      <p style="margin:0;">Je suis vraiment content de t'avoir avec nous.</p>`;
    return sendDetailed(
      to,
      p ? `${prenom.trim()}, tu viens de faire le meilleur choix 🚀` : 'Tu viens de faire le meilleur choix 🚀',
      accueilTemplate('Bienvenue dans l’incubateur 🎉', body, 'Commencer ma formation →', `${SITE_URL}/mes-formations`),
      scheduledAt
    );
  }

  const body = `
    <p style="margin:0 0 12px;">${salut}</p>
    <p style="margin:0 0 12px;">Ton paiement est bien confirmé et <b>ton accès à L'École des Freelances est activé</b>. Je voulais vérifier que tu as bien reçu tes accès, car je vois que tu ne t'es pas encore connecté(e) à la plateforme.</p>
    ${encadre(`<b>Pour entrer, il te faut 2 minutes :</b><br/>
      1️⃣ Clique sur le bouton ci-dessous<br/>
      2️⃣ Crée ton compte avec <b>cette adresse e-mail exactement</b> : ${escapeHtml(to)}<br/>
      3️⃣ Choisis un mot de passe et <b>note-le bien</b><br/>
      🔓 Ton accès s'ouvre tout seul dès que ton compte est créé.`)}
    <p style="margin:0 0 12px;">Et je tiens à te rassurer : <b>tu viens de faire le meilleur achat de ta vie.</b> Tu vas apprendre énormément de choses, décrocher tes premiers clients et gagner de l'argent avec tes nouvelles compétences. Il ne manque plus que toi sur la plateforme.</p>`;
  const foot = `<p style="font-size:12px;line-height:1.6;color:#8a8a8a;text-align:center;margin:0;">
      Tu as déjà un compte ? <a href="${SITE_URL}/connexion" style="color:#4a4a4a;">Connecte-toi ici</a>.<br/>
      Un souci pour entrer ? Réponds simplement à cet e-mail, on s'occupe de toi.</p>`;
  return sendDetailed(
    to,
    p ? `${prenom.trim()}, as-tu bien reçu tes accès ? 🎁` : 'As-tu bien reçu tes accès ? 🎁',
    accueilTemplate('Ton accès t’attend', body, 'Créer mon compte maintenant →', `${SITE_URL}/inscription`, foot),
    scheduledAt
  );
}

/** Lundi midi : message chaleureux à tous les nouveaux élèves de la semaine. */
export async function sendAccueilLundiEmail(
  to: string,
  prenom: string,
  aUnCompte: boolean,
  scheduledAt?: string
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const p = prenom.trim() ? escapeHtml(prenom.trim()) : '';
  const salut = p ? `Hello ${p},` : 'Hello,';
  const pasDeCompte = aUnCompte
    ? ''
    : encadre(`<b>Tu n'as pas encore créé ton compte ?</b> Ton accès est pourtant actif. Va sur <b>lecoledesfreelances.com/inscription</b>, crée ton compte avec <b>${escapeHtml(to)}</b>, et tu entres directement dans le programme.`);
  const body = `
    <p style="margin:0 0 12px;">${salut}</p>
    <p style="margin:0 0 12px;">Tu as rejoint l'incubateur cette semaine, et je voulais prendre un moment pour t'écrire personnellement.</p>
    <p style="margin:0 0 12px;">Ici, on se soucie vraiment de ton évolution. Tu n'es pas un numéro de commande : tu es un futur freelance qu'on va accompagner jusqu'à ses premiers résultats. C'est pour ça que je tenais à m'assurer que tu as bien pris tes marques et que tu sais tout ce que tu peux faire dès aujourd'hui.</p>
    ${encadre(`<b>Ce qui t'attend sur la plateforme :</b><br/>
      🎬 <b>Les cours</b> : avance à ton rythme, vidéo après vidéo<br/>
      ✍️ <b>Les exercices</b> : fais-les directement sur la plateforme, tes coachs les corrigent<br/>
      🔴 <b>Les coachings en live</b> : regarde dans Live &amp; Replay ceux qui arrivent cette semaine<br/>
      💬 <b>Tes coachs</b> : une question, un blocage ? Écris-leur, ils te répondent<br/>
      🤝 <b>La communauté</b> : partage tes progrès et tes victoires avec les autres élèves`)}
    ${pasDeCompte}
    <p style="margin:0 0 12px;">Prends vraiment la main sur la plateforme cette semaine. Même 30 minutes par jour suffisent pour que tout s'enchaîne très vite.</p>
    <p style="margin:0 0 12px;">Et rappelle-toi : <b>tu as fait le meilleur achat de ta vie.</b> Ce que tu vas apprendre ici va changer ta façon de travailler et te permettre de gagner de l'argent avec tes compétences. Je crois sincèrement en toi, et toute l'équipe est là pour te soutenir.</p>`;
  return sendDetailed(
    to,
    p ? `${prenom.trim()}, bienvenue dans la famille 💛` : 'Bienvenue dans la famille 💛',
    accueilTemplate('On est tellement contents de t’avoir avec nous', body, aUnCompte ? 'Ouvrir la plateforme →' : 'Créer mon compte →', aUnCompte ? `${SITE_URL}/tableau-de-bord` : `${SITE_URL}/inscription`),
    scheduledAt
  );
}

// ---------------------------------------------------------------------------
// Campagne « Ton avis » (questionnaire /avis) : 5 vagues du 10 au 12 déc. 2026.

const AVIS_URL = `${SITE_URL}/avis`;

/** Contenu de chaque vague (1 à 5) : objet + HTML personnalisé au prénom. */
export function avisEmail(wave: number, prenom: string): { subject: string; html: string } {
  const p = prenom.trim() ? escapeHtml(prenom.trim()) : '';
  const salut = p ? `Hello ${p},` : 'Hello,';
  const P = (t: string) => `<p style="margin:0 0 12px;">${t}</p>`;
  const questions = encadre(`<b>8 petites questions, 2 minutes :</b><br/>
    ⭐ ta note sur le programme<br/>
    🎯 la compétence que tu as préférée, et celle dans laquelle tu t'es lancé(e)<br/>
    💼 tes premiers clients et ce que tu as déjà gagné<br/>
    💡 tes idées pour améliorer le programme`);
  const cta = 'Donner mon avis (2 min) →';
  switch (wave) {
    case 1:
      return {
        subject: p ? `${prenom.trim()}, j'ai besoin de ton avis (2 minutes)` : "J'ai besoin de ton avis (2 minutes)",
        html: accueilTemplate(
          'Ton avis compte énormément pour moi',
          P(salut) +
            P("Depuis que tu as rejoint l'incubateur, tu as découvert les cours, les coachings, la communauté… Aujourd'hui, j'ai besoin de savoir <b>comment tu as vécu le programme</b>.") +
            questions +
            P("Sois totalement honnête : ce qui t'a plu comme ce qui t'a manqué. Chaque réponse est lue, et c'est grâce à elles qu'on améliore le programme pour toi et pour les prochains élèves.") +
            P('Merci d’avance, ça compte vraiment 🙏'),
          cta,
          AVIS_URL
        ),
      };
    case 2:
      return {
        subject: p ? `${prenom.trim()}, 2 minutes ce soir pour noter le programme ?` : '2 minutes ce soir pour noter le programme ?',
        html: accueilTemplate(
          'Tu as 2 minutes ce soir ?',
          P(salut) +
            P("Ce matin, je t'ai demandé ton avis sur le programme. Si tu n'as pas encore eu le temps, c'est le bon moment : <b>ça prend 2 minutes</b>, directement depuis ton téléphone.") +
            P('Une question à la fois, tu cliques sur ta réponse et ça passe tout seul à la suivante.') +
            P('Ton retour nous aide énormément 💛'),
          cta,
          AVIS_URL
        ),
      };
    case 3:
      return {
        subject: p ? `${prenom.trim()}, tu as déjà eu des clients ?` : 'Tu as déjà eu des clients ?',
        html: accueilTemplate(
          'Où en es-tu dans ton aventure de freelance ?',
          P(salut) +
            P("Je veux savoir où tu en es <b>pour de vrai</b> : tu t'es lancé(e) ? Tu as décroché tes premiers clients ? Ou tu es encore en train d'apprendre ? Toutes les réponses sont bonnes.") +
            P("C'est ce qui nous permet de voir ce qui marche, ce qui bloque, et d'adapter les coachings à tes besoins.") +
            questions +
            P('Ça prend 2 minutes, promis.'),
          cta,
          AVIS_URL
        ),
      };
    case 4:
      return {
        subject: p ? `${prenom.trim()}, il ne manque plus que ton avis` : 'Il ne manque plus que ton avis',
        html: accueilTemplate(
          'Les premiers avis arrivent',
          P(salut) +
            P("Les avis des élèves sur le programme arrivent, et ils nous aident déjà à préparer la suite. <b>Il ne manque plus que le tien.</b>") +
            P("Ta note, la compétence que tu as préférée, tes résultats, tes idées : c'est 2 minutes, et ça a un vrai impact sur ce qu'on va construire pour toi.") +
            P('Merci 🙏'),
          cta,
          AVIS_URL
        ),
      };
    default:
      return {
        subject: p ? `Dernier rappel ${prenom.trim()} : ton avis sur le programme` : 'Dernier rappel : ton avis sur le programme',
        html: accueilTemplate(
          'Dernier rappel 🙏',
          P(salut) +
            P("C'est mon dernier message à ce sujet : si tu n'as pas encore donné ton avis sur le programme, c'est maintenant.") +
            P('2 minutes, une question à la fois, depuis ton téléphone. Ton retour compte vraiment pour moi et pour toute l’équipe.') +
            P('Merci infiniment 💛'),
          cta,
          AVIS_URL
        ),
      };
  }
}

/**
 * Envoi groupé d'e-mails PERSONNALISÉS (un objet/HTML par destinataire) via
 * l'API batch de Resend, 100 par requête. Renvoie les index envoyés avec
 * succès ; s'arrête au premier quota/panne (429 ou 5xx).
 */
export async function sendBatchPersonalized(
  items: { to: string; subject: string; html: string }[]
): Promise<{ okIndexes: number[]; error?: string; stopped: boolean }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { okIndexes: [], error: 'RESEND_API_KEY manquante', stopped: true };
  const from = fromAddress();
  const okIndexes: number[] = [];
  let error: string | undefined;
  const CHUNK = 100;
  for (let i = 0; i < items.length; i += CHUNK) {
    const slice = items.slice(i, i + CHUNK);
    try {
      const res = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(slice.map((it) => ({ from, ...it }))),
      });
      if (res.ok) {
        slice.forEach((_, k) => okIndexes.push(i + k));
      } else {
        const j = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
        error ??= `${res.status} ${j?.name ?? ''} ${j?.message ?? ''}`.trim();
        if (res.status === 429 || res.status >= 500) return { okIndexes, error, stopped: true };
      }
    } catch (e) {
      error ??= e instanceof Error ? e.message : 'réseau';
      return { okIndexes, error, stopped: true };
    }
    if (i + CHUNK < items.length) await new Promise((r) => setTimeout(r, 700));
  }
  return { okIndexes, error, stopped: false };
}
