using System;
using System.IO;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Drawing;
using SolidWorks.Interop.sldworks;
public class CadPreview {
 static double[] Color(object value) { var a=value as double[];return a!=null&&a.Length>=3&&a[0]>=0?a:null; }
 static List<object> meshes;static int triangles;
 static long Identity(object o){if(o==null)return 0;IntPtr p=Marshal.GetIUnknownForObject(o);long id=p.ToInt64();Marshal.Release(p);return id;}
 static Dictionary<long,double[]> Materials(object value){var map=new Dictionary<long,double[]>();var materials=value as object[];if(materials==null)return map;
   foreach(IRenderMaterial m in materials){int rgb=m.PrimaryColor;double[] color=new double[]{(rgb&255)/255.0,((rgb>>8)&255)/255.0,((rgb>>16)&255)/255.0,0,0,0,0,m.Transparency,0};
    string texture=m.TextureFilename;
    if(!String.IsNullOrEmpty(texture)&&File.Exists(texture)&&(texture.StartsWith(@"C:\Program Files\SOLIDWORKS Corp\",StringComparison.OrdinalIgnoreCase)||texture.StartsWith(@"C:\ProgramData\SOLIDWORKS",StringComparison.OrdinalIgnoreCase))){try{using(var image=new Bitmap(texture)){double r=0,g=0,b=0,n=0;for(int x=0;x<image.Width;x+=Math.Max(1,image.Width/32))for(int y=0;y<image.Height;y+=Math.Max(1,image.Height/32)){var pixel=image.GetPixel(x,y);r+=pixel.R;g+=pixel.G;b+=pixel.B;n++;}color[0]=r/n/255; color[1]=g/n/255;color[2]=b/n/255;}}catch{}}
    var entities=m.GetEntities() as object[];if(entities!=null)foreach(var entity in entities)map[Identity(entity)]=color;
   }return map;
 }
 static double[] Appearance(object entity,Dictionary<long,double[]> map){double[] c;return map.TryGetValue(Identity(entity),out c)?c:null;}
 static void Body(IBody2 body, double[] transform, double[] inherited, string name,Dictionary<long,double[]> appearances) {
   var faces=body.GetFaces() as object[];if(faces==null)return;
   var baseColor=Appearance(body,appearances)??(body.HasMaterialPropertyValues()?Color(body.MaterialPropertyValues2):null)??inherited;
   var groups=new Dictionary<string,List<float>>();var colors=new Dictionary<string,double[]>();
   foreach(IFace2 face in faces){
     var data=face.GetTessTriangles(true) as float[];if(data==null||data.Length==0)continue;
     var col=Appearance(face,appearances)??(face.HasMaterialPropertyValues()?Color(face.MaterialPropertyValues):null)??baseColor??new double[]{0.65,0.68,0.72,0,0,0,0,0,0};
     string key=String.Join(",",col);if(!groups.ContainsKey(key)){groups[key]=new List<float>();colors[key]=col;}
     var points=groups[key];
     for(int i=0;i<data.Length;i+=3){double x=data[i],y=data[i+1],z=data[i+2];
       if(transform!=null){double scale=transform[12];points.Add((float)(scale*(x*transform[0]+y*transform[3]+z*transform[6])+transform[9]));points.Add((float)(scale*(x*transform[1]+y*transform[4]+z*transform[7])+transform[10]));points.Add((float)(scale*(x*transform[2]+y*transform[5]+z*transform[8])+transform[11]));}
       else{points.Add((float)x);points.Add((float)y);points.Add((float)z);}
     }
     triangles+=data.Length/9;if(triangles>3000000)throw new Exception("Model exceeds preview triangle limit");
   }
   foreach(var pair in groups)meshes.Add(new {name=name,positions=pair.Value,color=new double[]{colors[pair.Key][0],colors[pair.Key][1],colors[pair.Key][2]},opacity=colors[pair.Key].Length>7?Math.Max(0.05,1-colors[pair.Key][7]):1});
 }
 public static string Run(string root,string file,string output,string mode) {
   var existingProcesses=new HashSet<int>();
   foreach(var process in System.Diagnostics.Process.GetProcessesByName("SLDWORKS"))
     using(process) existingProcesses.Add(process.Id);
   var sw=(ISldWorks)Activator.CreateInstance(Type.GetTypeFromProgID("SldWorks.Application"));
   if(existingProcesses.Contains(sw.GetProcessID()))
     throw new Exception("Could not start a separate SOLIDWORKS preview session. Retry the preview.");
   try { return Render(sw,root,file,output,mode); }
   finally { sw.ExitApp(); }
 }
 static string Render(ISldWorks sw,string root,string file,string output,string mode) {
   root=Path.GetFullPath(root);string full=Path.GetFullPath(Path.Combine(root,file));
   if(!full.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("Invalid preview path");
   sw.SetCurrentWorkingDirectory(root);
   var catalog=new Dictionary<string,string[]>();
   foreach(string assembly in Directory.GetFiles(root,"*",SearchOption.AllDirectories)){
     if(!assembly.EndsWith(".sldasm",StringComparison.OrdinalIgnoreCase))continue;
     var deps=sw.GetDocumentDependencies2(assembly,false,true,false) as string[];var refs=new List<string>();
     if(deps!=null)for(int i=1;i<deps.Length;i+=2){string p=Path.GetFullPath(deps[i]);if(p.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))refs.Add(p.Substring(root.Length+1).Replace('\\','/'));}
     catalog[assembly.Substring(root.Length+1).Replace('\\','/')]=refs.ToArray();
   }
   var json=new JavaScriptSerializer(){MaxJsonLength=Int32.MaxValue};
   if(mode=="catalog"){File.WriteAllText(output,json.Serialize(new {references=catalog}));return "Catalog ready";}
   int errors=0,warnings=0;sw.SetCurrentWorkingDirectory(Path.GetDirectoryName(full));
   var existing=sw.GetOpenDocumentByName(full);if(existing!=null)throw new Exception("Preview staging document already open");
   IModelDoc2 doc=sw.OpenDoc6(full,full.EndsWith(".sldasm",StringComparison.OrdinalIgnoreCase)?2:1,3,"",ref errors,ref warnings);
   if(doc==null)throw new Exception("SOLIDWORKS could not open preview source: "+errors);
   try {
     var resolved=doc.GetDependencies2(true,true,false) as string[];
     if(resolved!=null)for(int i=1;i<resolved.Length;i+=2){
       var dependency=Path.GetFullPath(resolved[i]);
       if(!dependency.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||!File.Exists(dependency))
         throw new Exception("Preview could not resolve '"+Path.GetFileName(dependency)+"' inside this revision. Check that the referenced file was imported with the assembly and that its reference points to the imported copy.");
     }
     meshes=new List<object>();triangles=0;doc.GraphicsRedraw2();
     if(doc.GetType()==2){
       var assembly=(IAssemblyDoc)doc;assembly.ResolveAllLightWeightComponents(false);
       foreach(IComponent2 c in (object[])assembly.GetComponents(false)){
         if(c.IsSuppressed()||c.IsHidden(true))continue;
         var model=c.GetModelDoc2() as IModelDoc2;if(model==null)throw new Exception("A visible assembly component could not be resolved: "+c.Name2);if(model.GetType()!=1)continue;
         var appearances=Materials(model.Extension.GetRenderMaterials2(1,null));
         var componentAppearances=Materials(c.GetRenderMaterials2(1,null));
         var col=Appearance(c,componentAppearances)??Appearance(model,appearances)??Color(c.MaterialPropertyValues)??Color(model.MaterialPropertyValues);
         object info=null;var bodies=c.GetBodies3(0,out info) as object[];if(bodies==null)continue;
         var tr=c.Transform2;var matrix=tr==null?null:tr.ArrayData as double[];
         foreach(IBody2 b in bodies)Body(b,matrix,col,c.Name2,appearances);
       }
     }else{var bodies=((IPartDoc)doc).GetBodies2(0,true) as object[];var appearances=Materials(doc.Extension.GetRenderMaterials2(1,null));if(bodies!=null)foreach(IBody2 b in bodies)Body(b,null,Appearance(doc,appearances)??Color(doc.MaterialPropertyValues),Path.GetFileName(full),appearances);}
     if(triangles==0)throw new Exception("No display geometry available");
     File.WriteAllText(output,json.Serialize(new {meshes=meshes,triangles=triangles,references=catalog,source="SOLIDWORKS",limitations="Geometry and face/body colors. Textures, decals and rendering effects may differ.",warnings=warnings,errors=errors}));
     return "Preview ready: "+triangles+" triangles";
   }finally{sw.CloseDoc(doc.GetTitle());}
 }
}
