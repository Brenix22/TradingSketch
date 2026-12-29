type Point={x:number;y:number};
type Size={width:number;height:number};

export const isScreenNote=(kind:string)=>kind==='anchoredText'||kind==='anchoredNote';
export const isTextTool=(kind:string)=>kind==='note'||isScreenNote(kind);

// Keep the anchor relative to the price pane. Only a deliberate move changes it.
export function screenPosition(size:Size,point:Point,original?:Point,previous?:Point):Point {
  const fraction=(pixel:number,span:number,old:number,base?:number)=>
    Math.min(1,Math.max(0,base===undefined?pixel/span:base+(pixel-old)/span));
  return {x:fraction(point.x,size.width,original?.x??0,previous?.x),
          y:fraction(point.y,size.height,original?.y??0,previous?.y)};
}

export function screenPixel(size:Size,position:Point):Point {
  return {x:Math.min(position.x*size.width,Math.max(0,size.width-20)),
          y:Math.min(position.y*size.height,Math.max(0,size.height-20))};
}
