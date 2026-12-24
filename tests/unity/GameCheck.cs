using System;
using System.IO;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

public static class GameCheck {
    [Serializable] public class Layer { public string file; }
    [Serializable] public class Intro { public int end; public string mix; public string[] layers; }
    [Serializable] public class Manifest {
        public int sampleRate, start, end, sourceStart, sourceEnd;
        public string mix;
        public Intro intro;
        public Layer[] layers;
    }
    const string Root="Assets/GameLayers/";
    static AudioClip Read(string name,int frames) {
        var path=Root+name;
        var importer=(AudioImporter)AssetImporter.GetAtPath(path);
        importer.forceToMono=false;
        var settings=importer.defaultSampleSettings;
        settings.loadType=AudioClipLoadType.DecompressOnLoad;
        settings.compressionFormat=AudioCompressionFormat.PCM;
        settings.sampleRateSetting=AudioSampleRateSetting.PreserveSampleRate;
        importer.defaultSampleSettings=settings;
        importer.SaveAndReimport();
        var clip=AssetDatabase.LoadAssetAtPath<AudioClip>(path);
        if (!clip || clip.frequency!=48000 || clip.channels!=2 || clip.samples!=frames)
            throw new Exception("Wrong sample count "+path);
        return clip;
    }
    static float[] Samples(AudioClip clip) {
        var pcm=new float[clip.samples*2];
        if(!clip.GetData(pcm,0)) throw new Exception("PCM unavailable");
        return pcm;
    }
    public static void Verify(){
        var m=JsonUtility.FromJson<Manifest>(File.ReadAllText(Root+"loop.json"));
        if(m.start!=0 || m.end!=480000 || m.sourceStart!=96000 || m.sourceEnd!=576000 || m.intro.end!=m.sourceStart || m.layers.Length!=16 || m.sampleRate!=48000)
            throw new Exception("Bad manifest");
        var full=Samples(Read("reference.wav",m.sourceEnd));
        var head=Samples(Read(m.intro.mix,m.sourceStart));
        var loop=Samples(Read(m.mix,m.end));
        float peak=0,err=0;
        for(int i=0;i<full.Length;i++){
            peak=Math.Max(peak,Math.Abs(full[i]));
            err=Math.Max(err,Math.Abs(full[i]-(i<head.Length?head[i]:loop[i-head.Length])));
        }
        if(peak<0.001 || err>1f/32768)throw new Exception("PCM mismatch "+err+" peak "+peak);
        var sources=new List<AudioSource>();
        int active=0;
        for(int i=0;i<16;i++){
            var a=Read(m.intro.layers[i],m.sourceStart);
            var b=Read(m.layers[i].file,m.end);
            if(Array.Exists(Samples(b),v=>Math.Abs(v)>0.0001f))active++;
            foreach(var clip in new[]{a,b}){
                var src=new GameObject("TheorenoneLayer").AddComponent<AudioSource>();
                src.loop=clip==b;
                src.clip=clip;
                sources.Add(src);
            }
        }
        if(active<2)throw new Exception("Too few active layers");
        var time=AudioSettings.dspTime+0.5;
        foreach(var src in sources)src.PlayScheduled(time+(src.loop?m.sourceStart/(double)m.sampleRate:0));
        File.WriteAllText("game-result.txt","16 layers scheduled. Active loops="+active+" frames=96000+480000 peak="+peak+" max error="+err);
        foreach(var src in sources)UnityEngine.Object.DestroyImmediate(src.gameObject);
    }
}
