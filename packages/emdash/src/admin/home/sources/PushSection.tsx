import { Banner, Button, Input, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { describeError } from "../../errors.js";
import { type Msg, useT } from "../../i18n.js";
import { queryKeys } from "../../queries.js";
import { whenLabel } from "../shared/When.js";
import { M } from "./messages.js";

/** A read-only value with a Copy button beside it. */
function CopyField(props: { label: string; value: string; copyLabel: string; onCopy(): void }) {
	const t = useT();
	return (
		<div className="flex items-end gap-2">
			<div className="min-w-0 flex-1">
				<Input
					label={props.label}
					value={props.value}
					readOnly
					spellCheck={false}
					autoComplete="off"
					onFocus={(e: { target: HTMLInputElement }) => e.target.select()}
				/>
			</div>
			<Button variant="secondary" aria-label={props.copyLabel} onClick={props.onCopy}>
				{t(M.copy)}
			</Button>
		</div>
	);
}

/**
 * A push source's section in its edit dialog (connectors.md §11.2): the push URL with a Copy
 * button, the last delivery and the last failed verification, and, for a secret Flux Importer
 * generates (WooCommerce), Rotate and "Revoke the old secret now". A secret is shown once: the
 * one the save that turned push on answered (`secret`), or the one Rotate answers. Rotate and
 * Revoke apply at once, without Save.
 */
export function PushSection(props: { sourceId: string; secret?: string | undefined }) {
	const t = useT();
	const { i18n } = useLingui();
	const client = useQueryClient();
	const key = queryKeys.sourcePush(props.sourceId);
	const status = useQuery({
		queryKey: key,
		queryFn: () => api.sourcePush({ id: props.sourceId, action: "status" }),
		retry: false,
	});
	const [secret, setSecret] = useState<string | null>(props.secret ?? null);
	const [working, setWorking] = useState<"rotate" | "revoke" | null>(null);
	const [failure, setFailure] = useState<unknown>(null);
	const [copied, setCopied] = useState<Msg | null>(null);
	const when = (iso: string) => whenLabel(iso, Date.now(), i18n.locale, t);
	const copy = async (text: string) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(M.pushCopied);
		} catch {
			setCopied(M.pushCopyFailed);
		}
	};
	const act = async (action: "rotate" | "revoke") => {
		setWorking(action);
		setFailure(null);
		setCopied(null);
		try {
			if (action === "rotate") {
				const reply = await api.sourcePush({ id: props.sourceId, action: "rotate" });
				setSecret(reply.secret);
			} else {
				await api.sourcePush({ id: props.sourceId, action: "revoke-previous" });
			}
			await client.invalidateQueries({ queryKey: key });
		} catch (e) {
			setFailure(e);
		} finally {
			setWorking(null);
		}
	};
	const data = status.data;
	const failed = failure === null ? null : describeError(failure);
	return (
		<fieldset className="min-w-0 space-y-3 rounded-lg border border-kumo-hairline p-4">
			<legend className="px-1 text-sm font-semibold">{t(M.pushTitle)}</legend>
			<p className="text-sm text-kumo-subtle">{t(M.pushHint)}</p>
			{status.isPending ? <Loader aria-label={t(M.pushTitle)} /> : null}
			{status.isError ? <Banner variant="alert" description={t(M.pushLoadFailed)} /> : null}
			{data === undefined ? null : (
				<>
					{data.url === null ? (
						<p className="text-sm">{t(M.pushNoUrl)}</p>
					) : (
						<CopyField
							label={t(M.pushUrl)}
							value={data.url}
							copyLabel={t(M.copyPushUrl)}
							onCopy={() => void copy(data.url as string)}
						/>
					)}
					{secret === null ? null : (
						<div className="space-y-1">
							<CopyField
								label={t(M.pushSecret)}
								value={secret}
								copyLabel={t(M.copySecret)}
								onCopy={() => void copy(secret)}
							/>
							<p className="text-sm text-kumo-subtle">{t(M.pushSecretOnce)}</p>
						</div>
					)}
					<p role="status" className="text-sm empty:hidden">
						{copied === null ? "" : t(copied)}
					</p>
					<p className="text-sm">
						{data.lastDeliveryAt === null
							? t(M.pushNoDelivery)
							: t(M.pushLastDelivery, { when: when(data.lastDeliveryAt) })}
					</p>
					{data.lastFailedVerificationAt === null ? null : (
						<p className="text-sm">
							{t(M.pushLastFailed, { when: when(data.lastFailedVerificationAt) })}
						</p>
					)}
					{data.rotatedAt === null ? null : (
						<p className="text-sm">{t(M.pushRotated, { when: when(data.rotatedAt) })}</p>
					)}
					{data.generated ? (
						<div className="flex flex-wrap gap-3">
							<Button
								variant="secondary"
								loading={working === "rotate"}
								disabled={working !== null}
								onClick={() => void act("rotate")}
							>
								{t(M.pushRotate)}
							</Button>
							{data.rotatedAt === null ? null : (
								<Button
									variant="destructive"
									loading={working === "revoke"}
									disabled={working !== null}
									onClick={() => void act("revoke")}
								>
									{t(M.pushRevoke)}
								</Button>
							)}
						</div>
					) : null}
				</>
			)}
			{failed === null ? null : (
				<Banner variant="alert" description={t(failed.msg, failed.values)} />
			)}
		</fieldset>
	);
}
