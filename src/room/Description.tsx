import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { type Room, saveDescription } from '../api'
import { EditIcon } from '../icons'
import { field, primaryButton, quietButton, Section } from '../ui'

/** The room's description in Markdown: the agenda or topic, set by the owner. */
export function Description({
	room,
	owner,
	onChanged,
}: {
	room: Room
	owner: boolean
	onChanged: () => Promise<unknown>
}) {
	const [draft, setDraft] = useState<string | null>(null)
	const [preview, setPreview] = useState(false)
	const [saving, setSaving] = useState(false)

	if (!owner && !room.description) return null

	async function save() {
		if (draft === null) return
		setSaving(true)
		try {
			await saveDescription(room.meeting.id, draft)
			await onChanged()
			setDraft(null)
		} catch {
			alert('Could not save the description. Try again.')
		} finally {
			setSaving(false)
		}
	}

	// The editor stays put while the owner previews the page as a guest.
	if (draft !== null && owner) {
		return (
			<Section
				title="About"
				actions={
					<div className="flex gap-1 text-sm">
						<button
							type="button"
							onClick={() => setPreview(false)}
							className={`${quietButton} ${preview ? '' : 'font-semibold text-ink'}`}
						>
							Write
						</button>
						<button
							type="button"
							onClick={() => setPreview(true)}
							className={`${quietButton} ${preview ? 'font-semibold text-ink' : ''}`}
						>
							Preview
						</button>
					</div>
				}
			>
				{preview ? (
					<Rendered text={draft || '_Nothing yet._'} />
				) : (
					<textarea
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						rows={10}
						maxLength={20000}
						placeholder={'## This week\n\n- Test the new arm\n- Plan the build schedule'}
						className={`${field} w-full p-3 font-mono text-sm leading-relaxed`}
					/>
				)}
				<div className="flex items-center gap-2 text-sm">
					<button type="button" onClick={save} disabled={saving} className={primaryButton}>
						Save
					</button>
					<button type="button" onClick={() => setDraft(null)} className={quietButton}>
						Cancel
					</button>
					<span className="text-muted">
						Markdown: **bold**, _italic_, # headings, - lists, [links](https://…)
					</span>
				</div>
			</Section>
		)
	}

	return (
		<Section
			title="About"
			actions={
				owner && (
					<button
						type="button"
						onClick={() => {
							setDraft(room.description)
							setPreview(false)
						}}
						className={`${quietButton} text-sm`}
					>
						<EditIcon />
						Edit
					</button>
				)
			}
		>
			{room.description ? (
				<Rendered text={room.description} />
			) : (
				<p className="text-sm text-muted">
					Add the agenda or topic so everyone knows what's coming.
				</p>
			)}
		</Section>
	)
}

/** Markdown as HTML. HTML written into it is left out, and unsafe links are dropped. */
function Rendered({ text }: { text: string }) {
	return (
		<div className="prose prose-room max-w-[68ch]">
			<Markdown
				remarkPlugins={[remarkGfm]}
				components={{
					a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
				}}
			>
				{text}
			</Markdown>
		</div>
	)
}
