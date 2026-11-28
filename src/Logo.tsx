import { useAppConfig } from './brand'

export function Logo() {
	const { brand } = useAppConfig()
	return (
		<div className="flex items-center gap-3">
			{brand.logo ? (
				<img src={brand.logo} alt="" width={40} height={40} className="size-10 rounded-lg" />
			) : brand.name === 'Core7 Meet' ? (
				<img
					src="/core7-icon.png?v=icon2"
					alt=""
					width={40}
					height={40}
					className="size-10 rounded-lg"
				/>
			) : (
				<span
					aria-hidden="true"
					className="grid size-10 shrink-0 place-content-center rounded-lg bg-brand-500 text-white"
				>
					<svg viewBox="0 0 24 24" className="size-5 fill-current" aria-hidden="true">
						<path d="M4 7a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7Zm14.5 2.4 3.5-2.1v9.4l-3.5-2.1V9.4Z" />
					</svg>
				</span>
			)}
			<span className="text-2xl font-bold tracking-tight">
				{brand.name === 'Core7 Meet' ? (
					<>
						Core<span className="text-brand-500">7</span> Meet
					</>
				) : (
					brand.name
				)}
			</span>
		</div>
	)
}
