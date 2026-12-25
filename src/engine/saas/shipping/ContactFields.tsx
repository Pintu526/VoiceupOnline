// Contact and address, with the buyer's saved addresses on top. A saved address also sets the area when the form has one.
import type { Path } from "../client";
import type { Contact } from "../commerce/client";
import { ContactInputs, type Commerce } from "../commerce/parts";
import { UseAddress } from "./Shipping";

export function ContactFields({ value, onChange, address, onPlace, c }: { value: Contact; onChange: (value: Contact) => void; address: boolean; onPlace?: (place: Path) => void; c: Commerce }) {
  return <><UseAddress c={c} onUse={(a) => { onChange({ ...a.contact }); onPlace?.(a.territory); }} /><ContactInputs value={value} onChange={onChange} address={address} c={c} /></>;
}
