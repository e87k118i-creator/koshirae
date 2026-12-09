// Self-contained image PDF: Japanese text is rendered with the device's fonts.
// No remote service, font download, or user data persistence.
export function imagePdf(pages) {
  if (!pages.length) throw Error('PDFのページがありません');
  const encoder = new TextEncoder(), parts = [], offsets = [0]; let length = 0;
  const add = value => {const bytes = typeof value === 'string' ? encoder.encode(value) : value; parts.push(bytes); length += bytes.length;};
  const object = (id, body, stream) => {offsets[id] = length; add(`${id} 0 obj\n${body}`); if(stream){add('\nstream\n');add(stream);add('\nendstream');}add('\nendobj\n');};
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);
  pages.forEach((page,i) => {
    const id=3+i*3, content=encoder.encode('q 595.28 0 0 841.89 0 0 cm /Image Do Q');
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Image ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
    object(id+1, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>`,page.bytes);
    object(id+2, `<< /Length ${content.length} >>`, content);
  });
  const xref=length;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for(let i=1;i<offsets.length;i++)add(`${String(offsets[i]).padStart(10,'0')} 00000 n \n`);
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts,{type:'application/pdf'});
}
export function pdfFilename(title) {
  return (String(title||'こしらえレシピ').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').slice(0,80)||'こしらえレシピ')+'.pdf';
}
export async function createRecipePdf(recipe, ingredients, {photoBlob, stepPhotoBlobs=[], citation='', signal}={}) {
  await document.fonts.ready;
  const W=1240,H=1754,M=104,RIGHT=W-M,BOTTOM=H-110,INK='#30392c',GREEN='#69764f';
  const pages=[]; let canvas, ctx, y, pageNumber=0;
  const check=()=>{if(signal?.aborted)throw Error('PDF作成を中止しました');};
  const font=(size=21,bold=false)=>{ctx.font=`${bold?'600 ':''}${size}px "Hiragino Mincho ProN", "Yu Mincho", serif`;ctx.fillStyle=INK;ctx.textAlign='left';};
  async function finish(){
    if(!canvas)return;
    font(14);ctx.fillStyle=GREEN;ctx.textAlign='center';ctx.fillText(`こしらえ  /  ${pageNumber}`,W/2,H-60);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));
    if(!blob)throw Error('PDF画像を作成できません');
    pages.push({width:W,height:H,bytes:new Uint8Array(await blob.arrayBuffer())});
    canvas.width=1;canvas.height=1;
  }
  async function page(){
    check();await finish();if(pages.length>=60)throw Error('レシピが長すぎます。60ページ以内に分けてください');
    canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);ctx.textBaseline='top';pageNumber++;
    font(32);ctx.fillStyle=GREEN;ctx.fillText('こしらえ',M,70);font(14);ctx.fillStyle=GREEN;ctx.textAlign='right';ctx.fillText('暮らしの料理帖 / MY RECIPE BOOK',RIGHT,84);
    ctx.strokeStyle=GREEN;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(M,120);ctx.lineTo(RIGHT,120);ctx.stroke();y=151;
    if(pageNumber>1){font(17);ctx.fillText(String(recipe.title).slice(0,45)+'（続き）',M,y);y+=40;}
  }
  async function room(height){check();if(y+height>BOTTOM)await page();}
  function wrap(text,width,size,bold=false){
    font(size,bold);const rows=[];
    for(const paragraph of String(text??'').split(/\r?\n/)){
      let row='';for(const ch of paragraph){
        const hanging=/[、。，．！？）」』】]/u.test(ch)&&ctx.measureText(row).width<=width;
        if(row&&ctx.measureText(row+ch).width>width&&!hanging){rows.push(row);row=ch;}else row+=ch;
      }rows.push(row);
    }return rows;
  }
  async function text(value,{size=21,bold=false,x=M,width=RIGHT-x,gap=9,color=INK}={}){
    const rows=wrap(value,width,size,bold);
    for(const row of rows){await room(size+gap);font(size,bold);ctx.fillStyle=color;ctx.fillText(row,x,y);y+=size+gap;}
  }
  async function heading(label){await room(100);y+=20;await text(label,{size:27,bold:true,color:GREEN});ctx.strokeStyle='#cdd1bd';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(M,y+4);ctx.lineTo(RIGHT,y+4);ctx.stroke();y+=22;}
  try {
    await page();await text(recipe.category||'わたしのレシピ',{size:17,color:GREEN});y+=8;
    await text(recipe.title,{size:40,bold:true,gap:14});y+=10;
    await text(`${recipe.yieldAmount??''}${recipe.yieldUnit||''}${recipe.minutes?`　/　調理時間 ${recipe.minutes}分`:''}${recipe.onigiri?`　/　炊飯後のご飯 ${recipe.riceGrams}g`:''}`,{size:19,color:GREEN});y+=22;
    if(photoBlob){
      const url=URL.createObjectURL(photoBlob),image=new Image();
      try {image.src=url;await image.decode();check();const height=300;await room(height+20);const scale=Math.min((RIGHT-M)/image.naturalWidth,height/image.naturalHeight);ctx.fillStyle='#f1f1e8';ctx.fillRect(M,y,RIGHT-M,height);ctx.drawImage(image,M+((RIGHT-M)-image.naturalWidth*scale)/2,y+(height-image.naturalHeight*scale)/2,image.naturalWidth*scale,image.naturalHeight*scale);y+=height+18;} finally {URL.revokeObjectURL(url);}
    }
    // Keep materials on the left and method on the right on every page.
    const gutter=44,leftWidth=(RIGHT-M-gutter)/2.8,rightX=M+leftWidth+gutter,rightWidth=RIGHT-rightX;
    const materials=(recipe.lines||[]).map(line=>{
      const name=ingredients.find(i=>i.id===line.ingredientId)?.name||'名称未確認の材料';
      const quantity=line.amount==null ? line.original||'分量未確認' : new Intl.NumberFormat('ja-JP',{maximumFractionDigits:3}).format(Number(line.amount))+(line.unit||'');
      return {name,quantity};
    });
    font(21);
    const nameWidth=Math.min(220,Math.max(70,...materials.map(item=>ctx.measureText(item.name).width)));
    const amountX=M+nameWidth+18,amountWidth=M+leftWidth-amountX;
    const materialBlocks=materials.map(item=>{
      const names=wrap(item.name,nameWidth,21),amounts=wrap(item.quantity,amountWidth,21);
      return Array.from({length:Math.max(names.length,amounts.length)},(_,i)=>({name:names[i]||'',quantity:amounts[i]||''}));
    });
    const stepImageWidth=120,stepImageHeight=96,stepImageGap=20;
    const methodBlocks=(recipe.steps||[]).map((step,i)=>{
      const blob=stepPhotoBlobs[i],offset=blob?stepImageWidth+stepImageGap:0;
      const rows=wrap(`${i+1}.　${step}`,rightWidth-offset,22).map(text=>({text,height:32,offset}));
      if(blob){
        while(rows.length<4)rows.push({text:'',height:32,offset});
        rows[0].blob=blob;
      }
      return rows;
    });
    const leftState={block:0,line:0},rightState={block:0,line:0};
    const hasMore=(blocks,state)=>state.block<blocks.length;
    const columnHeading=(label,x,width,top)=>{
      font(27,true);ctx.fillStyle=GREEN;ctx.fillText(label,x,top);
      ctx.strokeStyle='#cdd1bd';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x,top+40);ctx.lineTo(x+width,top+40);ctx.stroke();
    };
    async function drawColumn(blocks,state,x,top,isMaterial){
      let cursor=top;
      while(hasMore(blocks,state)){
        check();const block=blocks[state.block],remaining=block.slice(state.line).reduce((sum,row)=>sum+(row.height||32),12);
        // Keep ordinary rows/steps together; split a genuinely page-long block safely.
        const fullPageCapacity=BOTTOM-(191+20+(isMaterial?87:62));
        if(state.line===0 && remaining<=fullPageCapacity && cursor+remaining>BOTTOM)break;
        while(state.line<block.length && cursor+(block[state.line].blob?128:(block[state.line].height||32))<=BOTTOM){
          const row=block[state.line];
          font(isMaterial?21:22);
          if(isMaterial){ctx.fillText(row.name,x,cursor);ctx.fillText(row.quantity,amountX,cursor);}
          else if(row.blob){
            const url=URL.createObjectURL(row.blob),image=new Image();
            try {
              image.src=url;await image.decode();check();
              const scale=Math.min(stepImageWidth/image.naturalWidth,stepImageHeight/image.naturalHeight);
              const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
              ctx.save();ctx.beginPath();ctx.roundRect(x,cursor+4,width,height,Math.min(16,width/2,height/2));ctx.clip();
              ctx.drawImage(image,x,cursor+4,width,height);ctx.restore();
              font(22);ctx.fillText(row.text,x+row.offset,cursor);
            } finally {URL.revokeObjectURL(url);image.src='';}
          } else ctx.fillText(row.text,x+(row.offset||0),cursor);
          state.line++;cursor+=row.height||32;
        }
        if(state.line<block.length)break;
        if(isMaterial){ctx.strokeStyle='#d8dacb';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x,cursor+2);ctx.lineTo(x+leftWidth,cursor+2);ctx.stroke();}
        state.block++;state.line=0;cursor+=12;
      }
      return cursor;
    }
    let firstColumns=true;
    while(firstColumns || hasMore(materialBlocks,leftState) || hasMore(methodBlocks,rightState)){
      await room(130);y+=20;const top=y;
      const showLeft=firstColumns||hasMore(materialBlocks,leftState),showRight=firstColumns||hasMore(methodBlocks,rightState);
      if(showLeft){columnHeading(firstColumns?'01　材料':'01　材料（続き）',M,leftWidth,top);font(15);ctx.fillStyle=GREEN;ctx.fillText('材料',M,top+58);ctx.fillText('分量',amountX,top+58);}
      if(showRight)columnHeading(firstColumns?'02　作り方':'02　作り方（続き）',rightX,rightWidth,top);
      const leftEnd=showLeft?await drawColumn(materialBlocks,leftState,M,top+87,true):top;
      const rightEnd=showRight?await drawColumn(methodBlocks,rightState,rightX,top+62,false):top;
      y=Math.max(leftEnd,rightEnd);firstColumns=false;
      if(hasMore(materialBlocks,leftState)||hasMore(methodBlocks,rightState))await page();
    }
    if(recipe.note){await heading('NOTE　覚書と工夫');await text(recipe.note);}
    let url='';try{const parsed=new URL(recipe.sourceUrl);if(['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)url=parsed.href;}catch{}
    if(citation||url){await heading('出典');if(citation)await text(citation,{size:16});if(url)await text(url,{size:15});}
    await finish();check();return new File([imagePdf(pages)],pdfFilename(recipe.title),{type:'application/pdf'});
  } finally {if(canvas){canvas.width=1;canvas.height=1;}}
}
