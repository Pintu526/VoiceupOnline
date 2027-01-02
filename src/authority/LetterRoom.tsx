import { engagementPhrase } from "./engagementWords";
import { letterLimit, roomIn } from "./letterLimits";

/** The room left in a letter, always visible, and said aloud only when it is no longer enough. */
export function LetterRoom({ id, text, limit = letterLimit, language }: { id: string; text: string; limit?: number; language: string }) {
  const also = (english: string) => engagementPhrase(language, english), number = (value: number) => value.toLocaleString(`${language}-IN`), room = roomIn(text, limit);
  return <small id={id} className={room < 0 ? "field-error vu-letter-room" : "vu-letter-room"} role={room < 0 ? "alert" : undefined}>
    {room < 0 ? `${also("Too long. Characters too many:")} ${number(-room)}. ${also("Nothing was cut off. Shorten the text yourself, then save it.")}` : `${also("Characters left:")} ${number(room)} / ${number(limit)}`}</small>;
}
