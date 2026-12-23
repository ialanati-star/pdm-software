import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
export function ModelPreview({
  file,
  revision,
  api,
}: {
  file: any;
  revision: number;
  api: (route: string, method?: string) => Promise<any>;
}) {
  const [enabled, setEnabled] = useState(false),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [expanded, setExpanded] = useState(false);
  const mount = useRef<HTMLDivElement>(null),
    reset = useRef(() => {});
  useEffect(() => {
    setEnabled(false);
    setData(null);
    setError("");
    setExpanded(false);
  }, [file.id, revision]);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false,
      timer: any;
    async function poll() {
      try {
        const result = await api("/files/" + file.id + "/preview");
        if (stopped) return;
        setStatus(result.status);
        if (result.status === "ready") setData(result);
        else if (result.status === "failed") setError(result.error);
        else timer = setTimeout(poll, 2000);
      } catch (e: any) {
        if (!stopped) setError(e.message);
      }
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, file.id, revision]);
  useEffect(() => {
    if (!data || !mount.current) return;
    const el = mount.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setData(null);
      setError("3D acceleration is unavailable on this computer.");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x16181d);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.85;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(),
      camera = new THREE.PerspectiveCamera(40, 1, 0.001, 100000),
      group = new THREE.Group();
    scene.add(group);
    const resources: any[] = [];
    for (const m of data.meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(m.positions, 3),
      );
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(
          ...(m.color as [number, number, number]),
        ).convertSRGBToLinear(),
        roughness: 0.6,
        metalness: 0.08,
        side: THREE.DoubleSide,
        transparent: m.opacity < 1,
        opacity: m.opacity,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = m.name;
      group.add(mesh);
      resources.push(geometry, material);
    }
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8996ad, 2));
    const key = new THREE.DirectionalLight(0xffffff, 3);
    key.position.set(3, 6, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xd7e6ff, 1.4);
    fill.position.set(-4, 1, -3);
    scene.add(fill);
    const box = new THREE.Box3().setFromObject(group),
      center = box.getCenter(new THREE.Vector3()),
      radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
    group.position.sub(center);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = radius * 0.03;
    controls.maxDistance = radius * 20;
    reset.current = () => {
      camera.position.set(radius * 1.6, radius, radius * 1.6);
      camera.near = radius / 1000;
      camera.far = radius * 100;
      camera.updateProjectionMatrix();
      controls.target.set(0, 0, 0);
      controls.update();
    };
    reset.current();
    const resize = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resize.observe(el);
    let frame = 0;
    function animate() {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    }
    animate();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.dispose();
      resources.forEach((r) => r.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [data, expanded]);
  if (!/[.]sld(prt|asm)$/i.test(file.path))
    return (
      <div className="preview-empty">
        3D preview is available for SOLIDWORKS parts and assemblies.
      </div>
    );
  return (
    <section
      className={"model-preview " + (expanded ? "preview-expanded" : "")}
    >
      <div className="preview-toolbar">
        <strong>3D preview</strong>
        <span>v{file.version}</span>
        {data && (
          <>
            <button onClick={() => reset.current()}>Fit</button>
            <button onClick={() => setExpanded(!expanded)}>
              {expanded ? "Close" : "Expand"}
            </button>
          </>
        )}
      </div>
      {data ? (
        <>
          <div
            ref={mount}
            className="preview-canvas"
            aria-label="Interactive 3D model"
          />
          <p className="preview-hint">
            Drag to rotate · Scroll to zoom · Right-drag to pan
          </p>
          <p className="preview-note">
            SOLIDWORKS geometry and colors. Textures and rendering may differ.
          </p>
        </>
      ) : (
        <div className="preview-empty">
          {error ? (
            <>
              <p>{error}</p>
              <button
                onClick={async () => {
                  setError("");
                  setEnabled(false);
                  try {
                    await api("/files/" + file.id + "/preview", "POST");
                    setEnabled(true);
                  } catch (e: any) {
                    setError(e.message);
                  }
                }}
              >
                Retry preview
              </button>
            </>
          ) : enabled ? (
            <>
              <span className="preview-spinner" />
              <p>
                {status === "queued"
                  ? "Waiting for host…"
                  : "Generating model on host…"}
              </p>
            </>
          ) : (
            <>
              <p>View the saved model in 3D.</p>
              <button className="secondary" onClick={() => setEnabled(true)}>
                Load 3D preview
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
