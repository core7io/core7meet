import { type FormEvent, useEffect, useState } from 'react'
import { encode } from 'uqr'
import {
	ApiError,
	getSignInOptions,
	newAuthenticator,
	setCredentials,
	signInAsOwner,
	signOut,
} from './api'
import { card, field, primaryButton, quietButton, Section, secondaryButton } from './ui'

/** The owner's password and authenticator, and signing out. */
export function SignInSettings({ email }: { email: string }) {
	const [passwordSignIn, setPasswordSignIn] = useState<boolean | null>(null)
	const [emailSignIn, setEmailSignIn] = useState(false)
	const [editing, setEditing] = useState(false)
	const [note, setNote] = useState<string | null>(null)

	useEffect(() => {
		getSignInOptions()
			.then((options) => {
				setPasswordSignIn(options.passwordSignIn)
				setEmailSignIn(options.emailSignIn)
			})
			.catch(() => {})
	}, [])

	async function leave(everywhere: boolean) {
		if (
			everywhere &&
			!confirm(
				'Sign out on every browser? Each one will need your password and a code from your authenticator again.',
			)
		)
			return
		await signOut(everywhere).catch(() => {})
		signInAsOwner()
	}

	return (
		<Section title="Sign-in">
			{passwordSignIn !== null && !editing && (
				<p className="text-sm text-muted">
					{passwordSignIn
						? 'You sign in with your password. A new browser also asks for a code from your authenticator.'
						: 'Set up a password and authenticator so you can sign in directly from this page.'}
				</p>
			)}
			{note && <p className="text-sm text-muted">{note}</p>}
			{editing && (
				<CredentialsForm
					email={email}
					emailSignIn={emailSignIn}
					onDone={(saved) => {
						setEditing(false)
						if (saved) {
							setPasswordSignIn(true)
							setNote('Saved. Other browsers were signed out.')
						}
					}}
				/>
			)}
			<div className="flex flex-wrap gap-1 text-sm">
				{passwordSignIn !== null && !editing && (
					<button
						type="button"
						onClick={() => {
							setNote(null)
							setEditing(true)
						}}
						className={quietButton}
					>
						{passwordSignIn ? 'Change password and authenticator' : 'Set up a password'}
					</button>
				)}
				<button type="button" onClick={() => leave(false)} className={quietButton}>
					Sign out
				</button>
				<button type="button" onClick={() => leave(true)} className={quietButton}>
					Sign out everywhere
				</button>
			</div>
		</Section>
	)
}

function CredentialsForm({
	email,
	emailSignIn,
	onDone,
}: {
	email: string
	emailSignIn: boolean
	onDone: (saved: boolean) => void
}) {
	const [authenticator, setAuthenticator] = useState<{ secret: string; uri: string } | null>(null)
	const [password, setPassword] = useState('')
	const [code, setCode] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

	useEffect(() => {
		newAuthenticator()
			.then(setAuthenticator)
			.catch(() => setError('Could not start. Reload and try again.'))
	}, [])

	async function submit(event: FormEvent) {
		event.preventDefault()
		if (!authenticator) return
		setBusy(true)
		setError(null)
		try {
			await setCredentials({ password, secret: authenticator.secret, code })
			onDone(true)
		} catch (error) {
			setError(
				error instanceof ApiError && error.code === 'wrong_code'
					? 'That code doesn’t match. Check the key was added to this login, then try the next code.'
					: 'Could not save it. Try again.',
			)
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-4 text-sm`}>
			{/* For password managers, which save the login under this email. */}
			<input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
			<label className="flex flex-col gap-1">
				<span className="font-medium">1. Choose a password</span>
				<span className="text-muted">
					At least 12 characters. Your password manager can generate one: save it as a login for
					this site with your email, {email}.
				</span>
				<input
					type="password"
					name="new-password"
					autoComplete="new-password"
					value={password}
					onChange={(event) => setPassword(event.target.value)}
					required
					minLength={12}
					maxLength={256}
					className={field}
				/>
			</label>
			<div className="space-y-2">
				<p className="font-medium">2. Add the authenticator key to that login</p>
				<p className="text-muted">
					In your password manager or authenticator app, paste this key or scan the QR code.
				</p>
				{authenticator ? (
					<div className="flex flex-wrap items-center gap-4">
						<QrCode text={authenticator.uri} />
						<div className="min-w-0 space-y-2">
							<code className="block break-all font-mono text-base tracking-wider">
								{authenticator.secret.match(/.{1,4}/g)?.join(' ')}
							</code>
							<button
								type="button"
								onClick={() => navigator.clipboard.writeText(authenticator.secret)}
								className={secondaryButton}
							>
								Copy key
							</button>
						</div>
					</div>
				) : (
					<p className="text-muted">Making a key…</p>
				)}
			</div>
			<label className="flex flex-col gap-1">
				<span className="font-medium">3. Enter the 6-digit code your authenticator now shows</span>
				<input
					name="totp"
					autoComplete="one-time-code"
					inputMode="numeric"
					pattern="[0-9 ]{6,7}"
					value={code}
					onChange={(event) => setCode(event.target.value)}
					required
					className={`${field} max-w-40 tracking-widest`}
				/>
			</label>
			<p className="text-muted">
				Saving signs out every other browser.
				{emailSignIn
					? ' If you ever lose the password, sign in with an emailed code and set a new one.'
					: ' Save your password and authenticator key somewhere safe so you don’t get locked out.'}
			</p>
			{error && <p className="text-red-600 dark:text-red-400">{error}</p>}
			<div className="flex gap-2">
				<button type="submit" disabled={busy || !authenticator} className={primaryButton}>
					Save
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}

/** A QR code, dark on light whatever the theme, so cameras can read it. */
function QrCode({ text }: { text: string }) {
	const { size, data } = encode(text, { border: 2, ecc: 'M' })
	const path = data
		.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
		.join('')
	return (
		<svg
			viewBox={`0 0 ${size} ${size}`}
			className="size-40 shrink-0 rounded-md bg-white"
			role="img"
			aria-label="QR code for the authenticator key"
			shapeRendering="crispEdges"
		>
			<path d={path} fill="#000" />
		</svg>
	)
}
