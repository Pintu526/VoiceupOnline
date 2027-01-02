import type { CreativeFormat } from "./creativeFormats";

export interface FormatDesign {
 zoom:number; x:number; y:number;
 text:{
  title:string; subtitle:string; organizer:string; cta:string;
  language:"en"|"hi"|"or"; position:"top"|"center"|"bottom";
  alignment:"left"|"center"|"right"; fontSize:number; color:string;
  overlay:number; contrast:"normal"|"high"; safeMargin:number;
  showTitle:boolean; showSubtitle:boolean; showOrganizer:boolean; showCta:boolean;
 };
}
export type FormatDesigns=Record<CreativeFormat,FormatDesign>;
export interface DesignHistory {
 past:FormatDesigns[]; present:FormatDesigns; future:FormatDesigns[];
}
export function blankFormat():FormatDesign{
 return {zoom:100,x:50,y:50,text:{
  title:"",subtitle:"",organizer:"",cta:"",language:"en",
  position:"bottom",alignment:"left",fontSize:72,color:"#ffffff",
  overlay:.35,contrast:"high",safeMargin:48,
  showTitle:true,showSubtitle:true,showOrganizer:true,showCta:true
 }};
}
export function blankDesigns():FormatDesigns{
 return {hero:blankFormat(),social:blankFormat(),square:blankFormat(),portrait:blankFormat(),story:blankFormat()};
}
export function createHistory(present:FormatDesigns=blankDesigns()):DesignHistory{
 return {past:[],present,future:[]};
}
export function commit(history:DesignHistory,next:FormatDesigns):DesignHistory{
 if(JSON.stringify(history.present)===JSON.stringify(next))return history;
 return {past:[...history.past.slice(-49),history.present],present:next,future:[]};
}
export function undo(history:DesignHistory):DesignHistory{
 const previous=history.past[history.past.length-1];if(!previous)return history;
 return {past:history.past.slice(0,-1),present:previous,future:[history.present,...history.future]};
}
export function redo(history:DesignHistory):DesignHistory{
 const next=history.future[0];if(!next)return history;
 return {past:[...history.past,history.present],present:next,future:history.future.slice(1)};
}
export function updateFormat(history:DesignHistory,id:CreativeFormat,change:(value:FormatDesign)=>FormatDesign):DesignHistory{
 return commit(history,{...history.present,[id]:change(history.present[id])});
}
