// Music-only, non-destructive edge trimming. Positions are decoded PCM frames.
export function musicTrimRange(kind,frames,analysis,{sampleRate=48000,minSilenceMs=100}={}){
  if(!Number.isSafeInteger(frames)||frames<1||!Number.isFinite(sampleRate)||sampleRate<=0||!Number.isFinite(minSilenceMs)||minSilenceMs<0)throw Error('Invalid trim range');
  if(kind!=='music'||analysis.silent)return {startFrame:0,frames,trimmedFrames:0};
  const {leadingFrames,trailingFrames}=analysis;
  if(![leadingFrames,trailingFrames].every(n=>Number.isSafeInteger(n)&&n>=0)||leadingFrames+trailingFrames>=frames)throw Error('Invalid edge silence analysis');
  const minimum=Math.ceil(sampleRate*minSilenceMs/1000);
  const startFrame=leadingFrames>=minimum?leadingFrames:0;
  const tail=trailingFrames>=minimum?trailingFrames:0;
  return {startFrame,frames:frames-startFrame-tail,trimmedFrames:startFrame+tail};
}
