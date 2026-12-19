// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// IncomingMessage.close also fires after a normal POST body has been read.
// Watch the response socket until the reply has actually been sent.
function requestSignal(req,res){
  const controller=new AbortController();
  function close(){
    req?.off?.('aborted',close);
    res?.off?.('finish',close);
    res?.off?.('close',close);
    if(!res?.writableFinished)controller.abort();
  }
  if(req?.aborted||res?.destroyed)close();
  else{
    req?.once?.('aborted',close);
    res?.once?.('close',close);
    res?.once?.('finish',close);
  }
  return controller.signal;
}
module.exports={requestSignal};
