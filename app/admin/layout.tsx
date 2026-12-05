import { redirect } from 'next/navigation';
import Link from 'next/link';
import Logo from '@/components/Logo';
import AdminNav from '@/components/AdminNav';
import { IconArrowRight } from '@/components/Icons';
import { getCurrentProfile } from '@/lib/user';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Pastilles calculées DANS la base (avant : on téléchargeait tous les
  // messages d'élèves, des milliers de lignes, à chaque page admin),
  // en parallèle de la lecture du profil.
  const [profile, { data: badges }] = await Promise.all([
    getCurrentProfile(),
    createClient().rpc('admin_badges'),
  ]);
  if (!profile) redirect('/connexion');
  if (!profile.is_admin) redirect('/tableau-de-bord');
  const b = (badges ?? {}) as { messages?: number; suivi?: number };
  const messagesUnread = b.messages ?? 0;
  const suiviUnread = b.suivi ?? 0;

  return (
    <div className="min-h-screen bg-surface">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-content flex-col gap-3 px-4 py-3 sm:px-8">
          <div className="flex items-center justify-between">
            <Link href="/admin">
              <Logo />
            </Link>
            {/* Ordinateur : badge (le lien « Retour à l'app » est dans la barre) */}
            <span className="chip hidden bg-black/[0.05] text-muted sm:inline-flex">Administration</span>
            {/* Mobile : lien direct pour revenir à l'application */}
            <Link
              href="/tableau-de-bord"
              className="flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink transition hover:bg-black/[0.03] sm:hidden"
            >
              Retour à l&apos;app
              <IconArrowRight width={15} height={15} />
            </Link>
          </div>
          <AdminNav messagesUnread={messagesUnread} suiviUnread={suiviUnread} superAdmin={!!profile.is_super_admin} />
        </div>
      </header>
      <main className="mx-auto max-w-content px-4 py-6 sm:px-8 sm:py-8">{children}</main>
    </div>
  );
}
