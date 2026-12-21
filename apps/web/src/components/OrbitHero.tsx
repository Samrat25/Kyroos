import { useEffect, useRef } from "react";
import { ArrowDown } from "lucide-react";
import type { Locale } from "../i18n";

const cues = {en:"Scroll to explore", bn:"স্ক্রল করে দেখুন", hi:"स्क्रॉल करके देखें"};

export function OrbitHero({locale}:{locale:Locale}) {
  const media = useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    const video=media.current!;
    const scene=video.closest<HTMLElement>(".ky-scene")!;
    const motion=matchMedia("(prefers-reduced-motion: reduce)");
    const connection=(navigator as Navigator & {connection?:{saveData?:boolean}}).connection;
    const hero=scene.querySelector<HTMLElement>(".ky-hero")!;
    let frame=0;
    let target=0;
    let current=0;
    const clamp=(p:number)=>Math.min(1,Math.max(0,p));
    function seek(){
      if(!video.seeking && video.readyState>=1 && Number.isFinite(video.duration)){
        // Snap to the nearest encoded frame. Coalesce requests while the decoder is busy.
        const next=Math.round(current*(video.duration*24-1))/24;
        if(Math.abs(video.currentTime-next)>1/48)video.currentTime=next;
      }
    }
    function paint(){
      const delta=target-current;
      current=Math.abs(delta)<.0008 ? target : current+delta*.21;
      scene.style.setProperty("--progress",String(current));
      const blend=clamp((current-.025)/.17);
      scene.style.setProperty("--blend",String(blend*blend*(3-2*blend)));
      seek();
      frame=current===target?0:requestAnimationFrame(paint);
    }
    function measure(){
      const box=scene.getBoundingClientRect();
      const distance=scene.offsetHeight-hero.offsetHeight;
      const bar=parseFloat(getComputedStyle(hero).top)||0;
      target=clamp((bar-box.top)/Math.max(1,distance));
      if(!frame)frame=requestAnimationFrame(paint);
    }
    function stop(){
      cancelAnimationFrame(frame);
      frame=0;
      window.removeEventListener("scroll",measure);
      window.removeEventListener("resize",measure);
      scene.classList.remove("orbit-active");
      scene.style.removeProperty("--progress");
      scene.style.removeProperty("--blend");
    }
    function ready(){
      if(motion.matches || connection?.saveData || !video.hasAttribute("src"))return;
      scene.classList.add("orbit-active");
      window.addEventListener("scroll",measure,{passive:true});
      window.addEventListener("resize",measure);
      measure();
    }
    function configure(){
      if(motion.matches || connection?.saveData){
        stop();
        video.removeAttribute("src");
        video.load();
      }else{
        video.src="/kyroos-scroll.mp4";
      }
    }
    video.addEventListener("loadeddata",ready);
    video.addEventListener("seeked",seek);
    video.addEventListener("error",stop);
    motion.addEventListener("change",configure);
    configure();
    return ()=>{
      stop();
      motion.removeEventListener("change",configure);
      video.removeEventListener("loadeddata",ready);
      video.removeEventListener("seeked",seek);
      video.removeEventListener("error",stop);
    };
  },[]);
  return <div className="ky-art">
    <img src="/kyroos-orbit.webp" alt="" width="2172" height="724"/>
    <video ref={media} className="ky-film" width="1280" height="720" playsInline muted preload="auto" disablePictureInPicture aria-hidden="true"/>
    <span className="ky-ticks" aria-hidden="true"/>
    <a className="ky-scroll" href="#about"><ArrowDown size={15}/>{cues[locale]}<span aria-hidden="true"/></a>
  </div>;
}
