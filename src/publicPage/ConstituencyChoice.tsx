import "./mla.css";
import { useState } from "react";
import { phrase } from "../i18n/phrases";
import { useTranslation } from "../i18n/useTranslation";
import type { AuthorityRule } from "../types";
import type { resolveElectoralAuthoritiesForSigner } from "../utils/authority";

type Found = ReturnType<typeof resolveElectoralAuthoritiesForSigner>;

/** Who the signer's own appeal goes to: named where the place allows one MLA only, asked for where it does not. */
export function ConstituencyChoice({ found, hasPlace, onChoose }: { found: Found; hasPlace: boolean; onChoose: (authority: AuthorityRule | undefined) => void }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const [change, setChange] = useState(false);
  const { chosen, options, inDistrict, requiresExplicitSelection } = found;
  const asks = requiresExplicitSelection || change, list = change ? inDistrict : options;
  const districts = [...new Set(list.map((item) => item.district))].sort();
  const name = (item: AuthorityRule) => `${item.constituencyName || item.position}: ${item.name.replace(/\s+[—-]\s+MLA,.*$/, "")}`;
  const help = !hasPlace && found.mode !== "all" ? "Give your district and block above. The list then shows your constituency."
    : found.mode === "ambiguous_split_block" && !change ? "Your block or town lies in more than one constituency. Choose the one you vote in."
      : "Choose the constituency you vote in. Your appeal goes to its MLA.";

  return <fieldset className="v-mla">
    <legend>{say("Your MLA")}</legend>
    {chosen && <p className="v-mla-name" role="status"><strong>{chosen.name.replace(/\s+[—-]\s+MLA,.*$/, "")}</strong><span>{[chosen.constituencyName, chosen.party].filter(Boolean).join(", ")}</span></p>}
    {asks ? <label className="field"><span>{say("Assembly constituency")} *</span>
      <select required value={chosen?.id ?? ""} aria-describedby="mla-help" onChange={(event) => onChoose(list.find((item) => item.id === event.target.value))}>
        <option value="">{say("Choose your constituency")}</option>
        {districts.length > 1
          ? districts.map((district) => <optgroup key={district} label={district}>{list.filter((item) => item.district === district).map((item) => <option key={item.id} value={item.id}>{name(item)}</option>)}</optgroup>)
          : list.map((item) => <option key={item.id} value={item.id}>{name(item)}</option>)}
      </select>
      <small id="mla-help">{say(help)}</small></label>
      : <p className="v-mla-help">{say("Found from your block or town. Your appeal goes to this MLA.")}</p>}
    {!change && inDistrict.length > options.length && <button type="button" className="v-quiet" onClick={() => setChange(true)}>{say("I vote in another constituency")}</button>}
  </fieldset>;
}
