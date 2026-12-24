using System;
using System.IO;
using UnityEditor;
using UnityEngine;

public static class TheorenoneCheck
{
    [Serializable]
    public class Marker { public int sampleRate, start, end; }

    public static void Verify()
    {
        var marker = JsonUtility.FromJson<Marker>(File.ReadAllText("Assets/loop.json"));
        var sources = new AudioSource[2];
        for (int i = 0; i < sources.Length; ++i)
        {
            string path = "Assets/layer" + i + ".wav";
            var importer = (AudioImporter)AssetImporter.GetAtPath(path);
            var settings = importer.defaultSampleSettings;
            settings.loadType = AudioClipLoadType.DecompressOnLoad;
            settings.compressionFormat = AudioCompressionFormat.PCM;
            settings.sampleRateSetting = AudioSampleRateSetting.PreserveSampleRate;
            importer.defaultSampleSettings = settings;
            importer.forceToMono = false;
            importer.SaveAndReimport();
            var clip = AssetDatabase.LoadAssetAtPath<AudioClip>(path);
            if (!clip || clip.frequency != marker.sampleRate || clip.samples != marker.end - marker.start || clip.channels != 2)
                throw new Exception("Unexpected stem timebase: " + path);
            sources[i] = new GameObject("Layer").AddComponent<AudioSource>();
            sources[i].clip = clip;
            sources[i].loop = true;
        }
        var start = AudioSettings.dspTime + 0.5;
        foreach (var source in sources) source.PlayScheduled(start);
        File.WriteAllText("verification.txt", "Imported 2 stereo PCM layers, frames=" + sources[0].clip.samples + ", rate=" + marker.sampleRate + ", same DSP start scheduled");
        foreach (var source in sources) UnityEngine.Object.DestroyImmediate(source.gameObject);
    }
}
