import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { SignInButton } from '@/components/auth/sign-in-button';

export default async function LoginPage() {
  const session = await auth();

  // Geçerli oturumu olan kullanıcı login ekranına geri gelirse uygulamaya al.
  if (session && session.error !== 'RefreshTokenError') {
    redirect('/dashboard');
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <span className="brand-mark large">MP</span>
        <h1>Mini PMS</h1>
        {session?.error === 'RefreshTokenError' && (
          <p className="error-message">
            Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.
          </p>
        )}
        <SignInButton />
      </section>
    </main>
  );
}
