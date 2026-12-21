import { useEffect, useRef, useState } from "react";
import { ArrowDown, Pause, Play } from "lucide-react";
import type { Locale } from "../i18n";

const cues = {
  en:["Scroll to explore","Play animation","Pause animation","Enable scroll animation","Disable scroll animation"],
  bn:["স্ক্রল করে দেখুন","অ্যানিমেশন চালান","অ্যানিমেশন থামান","স্ক্রল অ্যানিমেশন চালু করুন","স্ক্রল অ্যানিমেশন বন্ধ করুন"],
  hi:["स्क्रॉल करके देखें","एनीमेशन चलाएँ","एनीमेशन रोकें","स्क्रॉल एनीमेशन चालू करें","स्क्रॉल एनीमेशन बंद करें"],
};

export function OrbitHero({locale}:{locale:Locale}) {
  const media=useRef<HTMLVideoElement>(null);
  const toggle=useRef<()=>void>(()=>{});
  const [playing,setPlaying]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const [optIn,setOptIn]=useState(false);
  const [restricted,setRestricted]=useState(false);
  useEffect(()=>{
    const video=media.current!;
    const scene=video.closest<HTMLElement>(".ky-scene")!;
    const hero=scene.querySelector<HTMLElement>(".ky-hero")!;
    const motion=matchMedia("(prefers-reduced-motion: reduce)");
    const connection=(navigator as Navigator & {connection?:{saveData?:boolean}}).connection;
    let frame=0, target=0, current=0;
    let manual=false;
    const clamp=(p:number)=>Math.min(1,Math.max(0,p));
    const progress=(p:number)=>scene.style.setProperty("--progress",String(p));
    function seek(){
      if(manual || video.seeking || video.readyState<1 || !Number.isFinite(video.duration))return;
      const next=Math.round(current*(video.duration*24-1))/24;
      if(Math.abs(video.currentTime-next)>1/48)video.currentTime=next;
    }
    function paint(){
      const delta=target-current;
      current=Math.abs(delta)<.0008 ? target : current+delta*.24;
      progress(current);
      const blend=clamp(current*13);
      scene.style.setProperty("--blend",String(blend*blend*(3-2*blend)));
      seek();
      frame=current===target?0:requestAnimationFrame(paint);
    }
    function measure(){
      const distance=scene.offsetHeight-hero.offsetHeight;
      const bar=parseFloat(getComputedStyle(hero).top)||0;
      const next=clamp((bar-scene.getBoundingClientRect().top)/Math.max(1,distance));
      if(manual && next===target)return;
      manual=false;
      video.pause();
      target=next;
      if(!frame)frame=requestAnimationFrame(paint);
    }
    function reset(){
      cancelAnimationFrame(frame);
      frame=0;
      video.pause();
      manual=false;
      window.removeEventListener("scroll",measure);
      window.removeEventListener("resize",measure);
      scene.classList.remove("orbit-active","film-ready");
      scene.style.removeProperty("--progress");
      scene.style.removeProperty("--blend");
    }
    function ready(){
      scene.classList.add("film-ready");
      if(manual)scene.style.setProperty("--blend","1");
      else if(scene.classList.contains("orbit-active"))measure();
    }
    function configure(){
      reset();
      setPlaying(false);
      const restricted=motion.matches || !!connection?.saveData;
      setRestricted(restricted);
      if(restricted && !optIn)return;
      // Reserve scroll distance immediately, even while the first frame loads.
      scene.classList.add("orbit-active");
      window.addEventListener("scroll",measure,{passive:true});
      window.addEventListener("resize",measure);
      if(video.readyState>=2)ready();
      else {video.preload="auto";video.load()}
      measure();
    }
    function onPlay(){setPlaying(true)}
    function onPause(){setPlaying(false)}
    function onTime(){
      if(manual && video.duration)progress(video.currentTime/video.duration);
    }
    function failed(){reset();setUnavailable(true)}
    toggle.current=()=>{
      if(!video.paused){video.pause();return}
      cancelAnimationFrame(frame);
      frame=0;
      manual=true;
      if(video.ended || video.currentTime>=video.duration-.05)video.currentTime=0;
      if(video.readyState>=2)ready();
      void video.play().catch(e=>{if(e.name!=="AbortError")failed()});
    };
    video.addEventListener("loadeddata",ready);
    video.addEventListener("seeked",seek);
    video.addEventListener("error",failed);
    video.addEventListener("play",onPlay);
    video.addEventListener("pause",onPause);
    video.addEventListener("timeupdate",onTime);
    function preferenceChanged(){
      if(optIn)setOptIn(false);
      else configure();
    }
    motion.addEventListener("change",preferenceChanged);
    configure();
    return ()=>{
      reset();
      motion.removeEventListener("change",preferenceChanged);
      video.removeEventListener("loadeddata",ready);
      video.removeEventListener("seeked",seek);
      video.removeEventListener("error",failed);
      video.removeEventListener("play",onPlay);
      video.removeEventListener("pause",onPause);
      video.removeEventListener("timeupdate",onTime);
    };
  },[optIn]);
  const label=cues[locale][playing?2:1];
  return <div className="ky-art">
    <img src="/kyroos-orbit.webp" alt="" width="2172" height="724"/>
    <video ref={media} className="ky-film" width="1280" height="720" playsInline muted preload="none" disablePictureInPicture aria-hidden="true">
      <source src="/kyroos-scroll.webm" type="video/webm"/>
      <source src="/kyroos-scroll.mp4" type="video/mp4"/>
    </video>
    <span className="ky-ticks" aria-hidden="true"/>
    {restricted && !unavailable
      ? <button type="button" className="ky-motion" onClick={()=>setOptIn(!optIn)}>
          <ArrowDown size={15}/>{cues[locale][optIn?4:3]}
        </button>
      : <a className="ky-scroll" href="#about"><ArrowDown size={15}/>{cues[locale][0]}<span aria-hidden="true"/></a>}
    {!unavailable&&<button className="ky-play" type="button" onClick={()=>toggle.current()} aria-label={label} title={label}>
      {playing?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor"/>}
    </button>}
  </div>;
}
