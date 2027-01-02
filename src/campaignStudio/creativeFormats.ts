export type CreativeFormat = "hero"|"social"|"square"|"portrait"|"story";
export interface CreativeFormatSpec {
  id:CreativeFormat; label:string; width:number; height:number; ratio:string;
  safeDesktop:number; safeMobile:number;
}
export const CREATIVE_FORMATS:Record<CreativeFormat,CreativeFormatSpec>={
 hero:{id:"hero",label:"Website hero",width:1600,height:900,ratio:"16:9",safeDesktop:48,safeMobile:72},
 social:{id:"social",label:"Social landscape",width:1600,height:838,ratio:"1.91:1",safeDesktop:48,safeMobile:72},
 square:{id:"square",label:"Square social",width:1200,height:1200,ratio:"1:1",safeDesktop:72,safeMobile:96},
 portrait:{id:"portrait",label:"Portrait",width:1200,height:1500,ratio:"4:5",safeDesktop:72,safeMobile:96},
 story:{id:"story",label:"Vertical story",width:1080,height:1920,ratio:"9:16",safeDesktop:96,safeMobile:120}
};
export const CREATIVE_FORMAT_ORDER:CreativeFormat[]=["hero","social","square","portrait","story"];
export function coverTransform(sourceWidth:number,sourceHeight:number,targetWidth:number,targetHeight:number,zoom=1){
 const ratio=Math.max(targetWidth/sourceWidth,targetHeight/sourceHeight)*zoom;
 return {width:sourceWidth*ratio,height:sourceHeight*ratio,ratio};
}
