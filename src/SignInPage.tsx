import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import {
	ApiError,
	bootstrapOwner,
	emailSignInHref,
	getMe,
	getSignInOptions,
	type SignInOptions,
	safeReturnPath,
	signInWithPassword,
} from './api'
import { parentLabel, useAppConfig } from './brand'
import { Logo } from './Logo'
import { PointCloud } from './PointCloud'
import { field, Notice, primaryButton, quietButton } from './ui'

/**
 * The owner's sign-in at `/owner`: email and password, which a password
 * manager fills, then an authenticator code on a browser that hasn't had one.
 * First-run setup uses `OWNER_BOOTSTRAP_SECRET` or Cloudflare Access's emailed code.
 */
export function SignInPage({ themeButton }: { themeButton: ReactNode }) {
	const { brand } = useAppConfig()
	const parent = parentLabel(brand)
	const [options, setOptions] = useState<SignInOptions | null>(null)
	const [email, setEmail] = useState('')
	const [password, setPassword] = useState('')
	const [code, setCode] = useState('')
	const [secret, setSecret] = useState('')
	const [needsCode, setNeedsCode] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const codeInput = useRef<HTMLInputElement>(null)
	const back = safeReturnPath()

	useEffect(() => {
		document.title = `Sign in · ${brand.name}`
		getMe()
			.then((me) => {
				if (me?.role === 'owner') return location.replace(back)
				return getSignInOptions().then(setOptions)
			})
			.catch(() => setOptions({ passwordSignIn: false, emailSignIn: false, bootstrap: false }))
	}, [back, brand.name])

	useEffect(() => {
		if (needsCode) codeInput.current?.focus()
	}, [needsCode])

	async function submit(event: FormEvent) {
		event.preventDefault()
		setBusy(true)
		setError(null)
		try {
			await signInWithPassword({ email, password, code: needsCode ? code : undefined })
			location.replace(back)
		} catch (error) {
			const reason = error instanceof ApiError ? error.code : undefined
			if (reason === 'code_required') setNeedsCode(true)
			else
				setError(
					reason === 'wrong'
						? 'That email or password isn’t right.'
						: reason === 'wrong_code'
							? 'That code isn’t right, or was already used. Wait for the next one.'
							: reason === 'locked'
								? options?.emailSignIn
									? 'Too many tries. Wait 15 minutes, or sign in with an emailed code.'
									: 'Too many tries. Wait 15 minutes and try again.'
								: 'Could not sign in. Try again.',
				)
			setCode('')
			setBusy(false)
		}
	}

	async function submitBootstrap(event: FormEvent) {
		event.preventDefault()
		setBusy(true)
		setError(null)
		try {
			await bootstrapOwner({ email, secret })
			location.replace(back)
		} catch (error) {
			const reason = error instanceof ApiError ? error.code : undefined
			setError(
				reason === 'already_set_up'
					? 'A password is already set up. Reload to sign in.'
					: 'That email or setup secret isn’t right.',
			)
			setSecret('')
			setBusy(false)
		}
	}

	return (
		<div className="relative isolate flex min-h-full flex-col overflow-hidden">
			<div className="pointer-events-none absolute inset-0 -z-10">
				<PointCloud variant="subtle" />
			</div>
			<header className="flex items-center justify-between gap-2 p-3 text-sm">
				<div className="flex items-center gap-1">
					<a href="/" className={`${quietButton} whitespace-nowrap`}>
						← Home
					</a>
					{brand.parentUrl && parent && (
						<a href={brand.parentUrl} className={`${quietButton} whitespace-nowrap`}>
							{parent}
						</a>
					)}
				</div>
				{themeButton}
			</header>
			<main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 pb-10">
				<div className="space-y-6 rounded-2xl border border-line bg-panel/85 p-6 shadow-xl backdrop-blur-md">
					<Logo mode={options === null ? 'loading' : 'settled'} />
					{options === null && <p className="text-sm text-muted">Loading…</p>}
					{options?.passwordSignIn && (
						<form onSubmit={submit} className="space-y-3 text-sm">
							<label className="flex flex-col gap-1">
								<span className="text-muted">Email</span>
								<input
									type="email"
									name="username"
									autoComplete="username"
									value={email}
									onChange={(event) => setEmail(event.target.value)}
									required
									className={field}
								/>
							</label>
							<label className="flex flex-col gap-1">
								<span className="text-muted">Password</span>
								<input
									type="password"
									name="password"
									autoComplete="current-password"
									value={password}
									onChange={(event) => setPassword(event.target.value)}
									required
									className={field}
								/>
							</label>
							{needsCode && (
								<label className="flex flex-col gap-1">
									<span className="text-muted">
										This browser is new. Enter the 6-digit code from your authenticator.
									</span>
									<input
										ref={codeInput}
										name="totp"
										autoComplete="one-time-code"
										inputMode="numeric"
										pattern="[0-9 ]{6,7}"
										value={code}
										onChange={(event) => setCode(event.target.value)}
										required
										className={`${field} tracking-widest`}
									/>
								</label>
							)}
							{error && <p className="text-red-600 dark:text-red-400">{error}</p>}
							<button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
								Sign in
							</button>
						</form>
					)}
					{options && !options.passwordSignIn && options.bootstrap && (
						<form onSubmit={submitBootstrap} className="space-y-3 text-sm">
							<Notice>
								Enter your owner email and setup secret to sign in and set up your password.
							</Notice>
							<label className="flex flex-col gap-1">
								<span className="text-muted">Email</span>
								<input
									type="email"
									name="email"
									autoComplete="username"
									value={email}
									onChange={(event) => setEmail(event.target.value)}
									required
									className={field}
								/>
							</label>
							<label className="flex flex-col gap-1">
								<span className="text-muted">Setup secret</span>
								<input
									type="password"
									name="secret"
									autoComplete="off"
									value={secret}
									onChange={(event) => setSecret(event.target.value)}
									required
									className={field}
								/>
							</label>
							{error && <p className="text-red-600 dark:text-red-400">{error}</p>}
							<button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
								Continue setup
							</button>
						</form>
					)}
					{options && !options.passwordSignIn && !options.bootstrap && options.emailSignIn && (
						<Notice>
							Sign in with a code sent to your email. Once in, you can set up a password.
						</Notice>
					)}
					{options && !options.passwordSignIn && !options.bootstrap && !options.emailSignIn && (
						<Notice>
							Owner sign-in is not set up yet. Configure <code>OWNER_BOOTSTRAP_SECRET</code> or
							Cloudflare Access to set your initial password.
						</Notice>
					)}
					{options?.emailSignIn && (
						<a
							href={emailSignInHref(back)}
							className={
								options.passwordSignIn || options.bootstrap
									? 'block text-center text-sm text-muted underline'
									: `${primaryButton} block text-center`
							}
						>
							{options.passwordSignIn
								? 'Lost your password? Sign in with an emailed code'
								: 'Email me a code'}
						</a>
					)}
				</div>
			</main>
		</div>
	)
}
