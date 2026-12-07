"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Crosshair, Pause, Play, ZoomIn, ZoomOut } from "lucide-react";
import { BackButton } from "./ui";
import { apiUrlObject } from "../lib/api";
import "../../lib/i18n";

type SubscriberTerrainPoint = {
  id?: string;
  name: string;
  total: number;
  active: number;
  forfait?: number | null;
  resigned: number;
};

export function SubscriberTerrain3D({ data, secteur = "" }: { data: SubscriberTerrainPoint[]; secteur?: string }) {
  const { t, i18n } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hoveredPoint, setHoveredPoint] = useState<SubscriberTerrainPoint | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [drilldown, setDrilldown] = useState<{ commune: SubscriberTerrainPoint; points: SubscriberTerrainPoint[] } | null>(null);
  const [selectedCommune, setSelectedCommune] = useState<SubscriberTerrainPoint | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [drilldownError, setDrilldownError] = useState<string | null>(null);
  const sourcePoints = drilldown?.points ?? data;
  const points = useMemo(() => sourcePoints.filter((point) => point.total > 0), [sourcePoints]);
  const pointsKey = points.map((point) => `${point.name}:${point.total}`).join("|");
  const isPlayingRef = useRef(isPlaying);
  const resetViewRef = useRef<() => void>(() => {});
  const adjustZoomRef = useRef<(zoomIn: boolean) => void>(() => {});
  const selectedCommuneRef = useRef<SubscriberTerrainPoint | null>(null);
  const hoveredPointRef = useRef<SubscriberTerrainPoint | null>(null);
  const drillTriggeredRef = useRef(false);
  const loadTourneesRef = useRef<(commune: SubscriberTerrainPoint) => void>(() => {});

  const loadTournees = useCallback(async (commune: SubscriberTerrainPoint) => {
    if (!commune.id) {
      setDrilldownError(t("subscriberTerrain.missingCommuneCode"));
      drillTriggeredRef.current = false;
      return;
    }

    setDrilldownLoading(true);
    setDrilldownError(null);
    try {
      const url = apiUrlObject("/subscribers");
      url.searchParams.set("commune", commune.id);
      if (secteur) url.searchParams.set("secteur", secteur);
      const response = await fetch(url.toString(), { credentials: "include" });
      if (!response.ok) throw new Error(t("subscriberTerrain.loadError"));
      const subscribers = await response.json();
      if (!Array.isArray(subscribers)) throw new Error(t("subscriberTerrain.invalidResponse"));

      const counts = new Map<string, SubscriberTerrainPoint>();
      for (const subscriber of subscribers) {
        const tournee = String(subscriber.tournee ?? "").trim() || t("subscriberTerrain.noTour");
        const point = counts.get(tournee) ?? {
          id: tournee,
          name: tournee,
          total: 0,
          active: 0,
          forfait: null,
          resigned: 0,
        };
        point.total += 1;
        if (String(subscriber.etatcpt ?? "") === "40") point.resigned += 1;
        counts.set(tournee, point);
      }
      const tourneePoints = Array.from(counts.values())
        .map((point) => ({ ...point, active: point.total - point.resigned }))
        .sort((left, right) => right.total - left.total);
      setSceneReady(false);
      setDrilldown({ commune, points: tourneePoints });
      selectedCommuneRef.current = null;
      hoveredPointRef.current = null;
      setSelectedCommune(null);
    } catch (error) {
      console.error("Failed to load subscriber tours.", error);
      setDrilldownError(error instanceof Error ? error.message : t("subscriberTerrain.tourLoadError"));
      drillTriggeredRef.current = false;
    } finally {
      setDrilldownLoading(false);
    }
  }, [secteur, t]);

  useEffect(() => {
    loadTourneesRef.current = (commune) => { void loadTournees(commune); };
  }, [loadTournees]);

  const returnToCommunes = () => {
    setSceneReady(false);
    setDrilldown(null);
    setDrilldownError(null);
    setSelectedCommune(null);
    selectedCommuneRef.current = null;
    hoveredPointRef.current = null;
    drillTriggeredRef.current = false;
  };

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || points.length === 0) return;
    setSceneReady(false);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    setWebglUnavailable(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.className = "absolute inset-0 h-full w-full touch-none";
    renderer.domElement.setAttribute("aria-label", t("subscriberTerrain.canvasLabel"));
    host.appendChild(renderer.domElement);

    const length = Math.max(38, points.length * 4.5);
    const width = 24;
    const spacing = Math.min(4.5, length / (points.length + 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#b9d7cf");
    scene.fog = new THREE.Fog("#b9d7cf", Math.max(28, length * 0.35), Math.max(86, length * 1.25));
    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, Math.max(120, length * 2.5));

    scene.add(new THREE.HemisphereLight("#f3fff8", "#214b45", 2.2));
    const sun = new THREE.DirectionalLight("#fff2ca", 3.1);
    sun.position.set(-8, 18, 7);
    scene.add(sun);

    const maxTotal = Math.max(...points.map((point) => point.total), 1);
    const locations = points.map((point, index) => ({
      point,
      x: (index - (points.length - 1) / 2) * spacing,
      z: Math.sin(index * 2.35) * 4.2,
      height: 1.5 + (point.total / maxTotal) * 4.5,
    }));

    const terrainHeight = (x: number, z: number) => {
      let height = 0.08 * Math.sin(x * 0.24) * Math.cos(z * 0.42);
      for (const location of locations) {
        const dx = (x - location.x) / Math.max(spacing * 0.78, 2.2);
        const dz = (z - location.z) / 3.1;
        height += location.height * Math.exp(-(dx * dx + dz * dz) * 1.2);
      }
      return height;
    };
    const nearestLocationAt = (x: number, z: number) => locations.reduce((nearest, location) => {
      const nearestDistance =
        ((nearest.x - x) / Math.max(spacing * 0.78, 2.2)) ** 2
        + ((nearest.z - z) / 3.1) ** 2;
      const locationDistance =
        ((location.x - x) / Math.max(spacing * 0.78, 2.2)) ** 2
        + ((location.z - z) / 3.1) ** 2;
      return locationDistance < nearestDistance ? location : nearest;
    });

    const terrainGeometry = new THREE.PlaneGeometry(length, width, Math.max(160, points.length * 8), 72);
    const positions = terrainGeometry.attributes.position as THREE.BufferAttribute;
    const colors: number[] = [];
    const low = new THREE.Color("#27695a");
    const middle = new THREE.Color("#67a86d");
    const high = new THREE.Color("#e0c879");
    for (let index = 0; index < positions.count; index += 1) {
      const x = positions.getX(index);
      const z = -positions.getY(index);
      const height = terrainHeight(x, z);
      positions.setZ(index, height);
      const color = height < 2.1
        ? low.clone().lerp(middle, Math.max(0, height / 2.1))
        : middle.clone().lerp(high, Math.min(1, (height - 2.1) / 4));
      colors.push(color.r, color.g, color.b);
    }
    terrainGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    terrainGeometry.computeVertexNormals();
    const terrain = new THREE.Mesh(
      terrainGeometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
    );
    terrain.rotation.x = -Math.PI / 2;
    scene.add(terrain);

    const markers: THREE.Mesh[] = [];
    const markerGeometry = new THREE.SphereGeometry(0.34, 16, 12);
    const markerMaterial = new THREE.MeshStandardMaterial({
      color: "#f8c34a",
      emissive: "#a55c18",
      emissiveIntensity: 0.65,
      roughness: 0.32,
      transparent: true,
      opacity: 0,
      colorWrite: false,
      depthWrite: false,
    });
    const labels: THREE.Sprite[] = [];
    for (const location of locations) {
      const marker = new THREE.Mesh(markerGeometry, markerMaterial.clone());
      marker.position.set(location.x, terrainHeight(location.x, location.z) + 1, location.z);
      marker.userData.point = location.point;
      markers.push(marker);
      scene.add(marker);

      const labelCanvas = document.createElement("canvas");
      const labelContext = labelCanvas.getContext("2d");
      if (!labelContext) throw new Error("Impossible de créer les étiquettes du relief.");
      labelContext.font = "700 32px sans-serif";
      const labelWidth = Math.ceil(labelContext.measureText(location.point.name).width + 32);
      labelCanvas.width = labelWidth;
      labelCanvas.height = 64;
      const context = labelCanvas.getContext("2d");
      if (!context) throw new Error("Impossible de créer les étiquettes du relief.");
      context.font = "700 32px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = "rgba(23, 58, 50, 0.92)";
      context.fillRect(0, 0, labelCanvas.width, labelCanvas.height);
      context.fillStyle = "#ffffff";
      context.fillText(location.point.name, labelCanvas.width / 2, labelCanvas.height / 2);

      const labelTexture = new THREE.CanvasTexture(labelCanvas);
      labelTexture.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }));
      label.position.set(location.x, marker.position.y + 1.05, location.z);
      label.scale.set(Math.min((labelWidth / labelCanvas.height) * 0.58, spacing * 1.6), 0.58, 1);
      label.renderOrder = 1;
      labels.push(label);
      scene.add(label);
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const initialDistance = Math.max(28, length * 0.68);
    camera.position.set(0, initialDistance * 0.46, initialDistance);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.minDistance = Math.max(5, spacing * 1.2);
    controls.maxDistance = Math.max(100, length * 2);
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.autoRotateSpeed = 0.5;
    controls.update();
    controls.saveState();
    const drillReturnDistance = initialDistance * 1.8;
    resetViewRef.current = () => controls.reset();
    adjustZoomRef.current = (zoomIn) => {
      const offset = camera.position.clone().sub(controls.target);
      offset.multiplyScalar(zoomIn ? 0.82 : 1.22);
      camera.position.copy(controls.target).add(offset);
      controls.update();
    };
    const drillDistance = Math.max(controls.minDistance * 1.8, spacing * 2.4);
    const handleControlsChange = () => {
      if (drilldown) {
        if (camera.position.distanceTo(controls.target) > drillReturnDistance) returnToCommunes();
        return;
      }
      if (drillTriggeredRef.current || camera.position.distanceTo(controls.target) > drillDistance) return;
      const nearestLocation = locations.reduce((nearest, location) => {
        const nearestDistance = (nearest.x - controls.target.x) ** 2 + (nearest.z - controls.target.z) ** 2;
        const locationDistance = (location.x - controls.target.x) ** 2 + (location.z - controls.target.z) ** 2;
        return locationDistance < nearestDistance ? location : nearest;
      });
      const commune = selectedCommuneRef.current ?? hoveredPointRef.current ?? nearestLocation.point;
      drillTriggeredRef.current = true;
      selectedCommuneRef.current = commune;
      setSelectedCommune(commune);
      loadTourneesRef.current(commune);
    };
    controls.addEventListener("change", handleControlsChange);

    const handlePointerMove = (event: PointerEvent) => {
      if (pointerDownPosition) {
        const deltaX = event.clientX - pointerDownPosition.x;
        const deltaY = event.clientY - pointerDownPosition.y;
        if (deltaX * deltaX + deltaY * deltaY > 36) draggedDuringPointer = true;
      }
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const terrainHit = raycaster.intersectObject(terrain, false)[0];
      const match = terrainHit && terrainHit.point.y > 0.25
        ? nearestLocationAt(terrainHit.point.x, terrainHit.point.z).point
        : undefined;
      hoveredPointRef.current = match ?? null;
      setHoveredPoint((current) => current?.name === match?.name ? current : match ?? null);
    };
    const handlePointerLeave = () => {
      hoveredPointRef.current = null;
      setHoveredPoint(null);
    };
    let pointerDownPosition: { x: number; y: number } | null = null;
    let draggedDuringPointer = false;
    const handlePointerDown = (event: PointerEvent) => {
      pointerDownPosition = { x: event.clientX, y: event.clientY };
      draggedDuringPointer = false;
    };
    const handlePointerUp = () => {
      pointerDownPosition = null;
    };
    const handleContextMenu = (event: MouseEvent) => event.preventDefault();
    const handleCanvasClick = (event: MouseEvent) => {
      if (draggedDuringPointer) {
        draggedDuringPointer = false;
        return;
      }
      if (drilldown) return;
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const marker = raycaster.intersectObjects(markers, false)[0]?.object as THREE.Mesh | undefined;
      const terrainHit = raycaster.intersectObject(terrain, false)[0];
      const commune = (marker?.userData.point as SubscriberTerrainPoint | undefined)
        ?? (terrainHit && terrainHit.point.y > 0.25
          ? nearestLocationAt(terrainHit.point.x, terrainHit.point.z).point
          : undefined);
      if (!commune) return;

      selectedCommuneRef.current = commune;
      hoveredPointRef.current = commune;
      drillTriggeredRef.current = false;
      setDrilldownError(null);
      const offset = camera.position.clone().sub(controls.target);
      const location = locations.find((entry) => entry.point.id === commune.id && entry.point.name === commune.name);
      const communePosition = location
        ? new THREE.Vector3(location.x, terrainHeight(location.x, location.z) + 1, location.z)
        : controls.target.clone();
      controls.target.copy(communePosition);
      camera.position.copy(communePosition).add(offset);
      controls.update();
    };
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", handlePointerLeave);
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("contextmenu", handleContextMenu);
    renderer.domElement.addEventListener("click", handleCanvasClick);
    const resizeObserver = new ResizeObserver(() => {
      const { width: hostWidth, height: hostHeight } = host.getBoundingClientRect();
      if (!hostWidth || !hostHeight) return;
      camera.aspect = hostWidth / hostHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(hostWidth, hostHeight, false);
    });
    resizeObserver.observe(host);

    let animationFrame = 0;
    let sceneReadyTimeout = 0;
    const animate = () => {
      animationFrame = window.requestAnimationFrame(animate);
      controls.autoRotate = isPlayingRef.current;
      controls.update();
      renderer.render(scene, camera);
    };
    animationFrame = window.requestAnimationFrame(animate);
    sceneReadyTimeout = window.setTimeout(() => setSceneReady(true), 120);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.clearTimeout(sceneReadyTimeout);
      resizeObserver.disconnect();
      controls.removeEventListener("change", handleControlsChange);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("contextmenu", handleContextMenu);
      renderer.domElement.removeEventListener("click", handleCanvasClick);
      controls.dispose();
      terrainGeometry.dispose();
      terrain.material.dispose();
      markerGeometry.dispose();
      markerMaterial.dispose();
      labels.forEach((label) => {
        label.material.map?.dispose();
        label.material.dispose();
      });
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh && object !== terrain) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
          else object.material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      setSceneReady(false);
    };
  }, [drilldown, points, pointsKey, t]);

  return (
    <section className="overflow-hidden rounded-2xl border border-[#d7e4df] bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-[#e8efec] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
        <div>
          <h3 className="mt-1 text-xl font-black text-[#163b32]">{t("subscriberTerrain.title")}</h3>
          <p className="mt-1 text-sm text-[#60766e]">
            {drilldown
              ? t("subscriberTerrain.toursForCommune", { commune: drilldown.commune.name, count: points.length })
              : selectedCommune
                ? t("subscriberTerrain.selectedCommune", { commune: selectedCommune.name })
                : t("subscriberTerrain.description")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {drilldown && (
            <BackButton
              onClick={returnToCommunes}
              className="mb-0 shrink-0"
              title={t("subscriberTerrain.backToCommunes")}
              ariaLabel={t("subscriberTerrain.backToCommunes")}
            >
              {t("subscriberTerrain.communes")}
            </BackButton>
          )}
          <button
            type="button"
            onClick={() => adjustZoomRef.current(false)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#d7e4df] text-[#244d42] transition-colors hover:bg-[#eff6f2]"
            title={t("subscriberTerrain.zoomOut")}
            aria-label={t("subscriberTerrain.zoomOut")}
          >
            <ZoomOut size={16} />
          </button>
          <button
            type="button"
            onClick={() => adjustZoomRef.current(true)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#d7e4df] text-[#244d42] transition-colors hover:bg-[#eff6f2]"
            title={t("subscriberTerrain.zoomIn")}
            aria-label={t("subscriberTerrain.zoomIn")}
          >
            <ZoomIn size={16} />
          </button>
          <button
            type="button"
            onClick={() => setIsPlaying((playing) => !playing)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#d7e4df] px-3 text-sm font-bold text-[#244d42] transition-colors hover:bg-[#eff6f2]"
            title={isPlaying ? t("subscriberTerrain.pauseRotation") : t("subscriberTerrain.startRotation")}
            aria-label={isPlaying ? t("subscriberTerrain.pauseRotation") : t("subscriberTerrain.startRotation")}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            {isPlaying ? t("subscriberTerrain.pause") : t("subscriberTerrain.resume")}
          </button>
          <button
            type="button"
            onClick={() => resetViewRef.current()}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#d7e4df] text-[#244d42] transition-colors hover:bg-[#eff6f2]"
            title={t("subscriberTerrain.resetView")}
            aria-label={t("subscriberTerrain.resetView")}
          >
            <Crosshair size={16} />
          </button>
        </div>
      </div>

      {points.length === 0 ? (
        <p className="p-8 text-center text-sm font-medium text-[#667085]">
          {drilldownLoading
            ? t("subscriberTerrain.loadingTours")
            : drilldownError
              ? drilldownError
              : drilldown
                ? t("subscriberTerrain.noTours")
                : t("subscriberTerrain.noCommuneData")}
        </p>
      ) : webglUnavailable ? (
        <p role="alert" className="p-8 text-center text-sm font-medium text-[#667085]">{t("subscriberTerrain.webglUnavailable")}</p>
      ) : (
        <div className="subscriber-terrain-viewport relative h-[360px] overflow-hidden bg-[#b9d7cf] sm:h-[460px]">
          <div ref={hostRef} className="absolute inset-0" />
          <div
            aria-hidden="true"
            className={`absolute inset-0 z-10 bg-[#b9d7cf] transition-opacity duration-500 ${sceneReady ? "pointer-events-none opacity-0" : "opacity-100"}`}
          />
          {(drilldownLoading || drilldownError) && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#173a32]/20 p-4 backdrop-blur-[2px] transition-opacity duration-300">
              <div className="rounded-xl border border-white/70 bg-white/95 px-5 py-3 text-center text-sm font-semibold text-[#244d42] shadow-xl">
                {drilldownLoading ? t("subscriberTerrain.loadingTours") : (
                  <>
                    <p role="alert" className="text-rose-700">{drilldownError}</p>
                    <BackButton onClick={returnToCommunes} className="mt-2 mb-0">
                      {t("subscriberTerrain.backToCommunes")}
                    </BackButton>
                  </>
                )}
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute left-4 top-4 rounded-lg border border-white/50 bg-[#173a32]/80 px-3 py-2 text-white shadow-lg backdrop-blur-sm sm:left-6 sm:top-6">
            <p className="text-[9px] font-black uppercase tracking-[0.18em] text-[#b8d7c9]">
              {drilldown ? t("subscriberTerrain.hoveredTour") : t("subscriberTerrain.hoveredCommune")}
            </p>
            <p className="mt-0.5 text-sm font-bold">{hoveredPoint?.name ?? (drilldown ? drilldown.commune.name : t("subscriberTerrain.overview"))}</p>
          </div>
          <div className="pointer-events-none absolute right-4 top-4 rounded-lg border border-white/50 bg-[#173a32]/80 px-3 py-2 text-right text-white shadow-lg backdrop-blur-sm sm:right-6 sm:top-6">
            <p className="text-[9px] font-black uppercase tracking-[0.18em] text-[#b8d7c9]">{drilldown ? t("subscriberTerrain.tours") : t("subscriberTerrain.communes")}</p>
            <p className="mt-0.5 text-sm font-bold">{points.length.toLocaleString(i18n.language)}</p>
          </div>
          <p className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/50 bg-[#173a32]/80 px-3 py-2 text-xs font-medium text-white shadow-lg backdrop-blur-sm sm:bottom-6">
            <span className="sm:hidden">{t("subscriberTerrain.touchControls")}</span>
            <span className="hidden sm:inline">{t("subscriberTerrain.mouseControls")}</span>
          </p>
          {hoveredPoint && (
            <div className="pointer-events-none absolute bottom-4 left-4 max-w-[calc(100%-2rem)] rounded-lg border border-white/60 bg-white/95 px-4 py-3 text-[#163b32] shadow-xl sm:bottom-6 sm:left-6">
              <p className="truncate text-sm font-black">{hoveredPoint.name}</p>
              <p className="mt-1 text-xs font-medium text-[#60766e]">
                <strong className="text-[#176b58]">{hoveredPoint.total.toLocaleString(i18n.language)}</strong> {t("subscriberTerrain.subscribers")}
                <span className="mx-1.5">·</span>{hoveredPoint.active.toLocaleString(i18n.language)} {t("subscriberTerrain.active")}
                {hoveredPoint.forfait != null && <><span className="mx-1.5">·</span>{hoveredPoint.forfait.toLocaleString(i18n.language)} {t("subscriberTerrain.plans")}</>}
                <span className="mx-1.5">·</span>{hoveredPoint.resigned.toLocaleString(i18n.language)} {t("subscriberTerrain.cancelled")}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
