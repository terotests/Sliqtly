package fi.sliqtly.kuvaalbumi;

import android.content.Context;
import android.graphics.Path;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * The offline map from assets/map.bin (tools/build-map.py): Natural Earth
 * land, lakes, rivers, regions, borders, roads and places of the Nordic
 * countries. Paths are in Web Mercator units minus (OX, OY), so floats stay
 * precise when zoomed in.
 */
public final class MapData {
    public static final int LAND = 0, LAKE = 1, RIVER = 2, REGION = 3, BORDER = 4, ROAD = 5, PLACE = 6;
    public static final int RANKS = 16;

    /** the box of the map, Web Mercator */
    public static final double X0 = mx(2.0), X1 = mx(34.0), Y0 = my(71.8), Y1 = my(53.0);
    /** Finland and Sweden: the first view */
    public static final double FX0 = mx(10.5), FX1 = mx(31.8), FY0 = my(69.6), FY1 = my(55.2);
    public static final double OX = X0, OY = Y0;

    public final List<Path> land = new ArrayList<>();
    public final List<Path> lakes = new ArrayList<>();
    public final int[] lakeRank;
    /** lines[kind][rank] */
    public final Path[][] lines = new Path[6][RANKS];
    public final List<Place> places = new ArrayList<>();

    public static final class Place {
        public int rank;
        public double x, y;
        public String name;
    }

    public static double mx(double lon) {
        return (lon + 180.0) / 360.0;
    }

    public static double my(double lat) {
        double s = Math.sin(Math.toRadians(Math.max(-85, Math.min(85, lat))));
        return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    }

    /** metres on the ground per Web Mercator unit at y */
    public static double metres(double y) {
        double lat = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * y))));
        return 40075016.0 * Math.cos(Math.toRadians(lat));
    }

    public MapData(Context c) throws IOException {
        List<Integer> lr = new ArrayList<>();
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(c.getAssets().open("map.bin"), 1 << 16))) {
            byte[] magic = new byte[4];
            in.readFully(magic);
            if (!"KAM1".equals(new String(magic, "US-ASCII"))) throw new IOException("map.bin");
            int layers = in.readUnsignedByte();
            for (int l = 0; l < layers; l++) {
                int kind = in.readUnsignedByte();
                int count = in.readInt();
                for (int i = 0; i < count; i++) {
                    int rank = in.readUnsignedByte();
                    if (kind == PLACE) {
                        Place p = new Place();
                        p.rank = rank;
                        p.x = in.readFloat();
                        p.y = in.readFloat();
                        byte[] b = new byte[in.readUnsignedShort()];
                        in.readFully(b);
                        p.name = new String(b, "UTF-8");
                        places.add(p);
                        continue;
                    }
                    boolean area = kind == LAND || kind == LAKE;
                    int r = Math.min(RANKS - 1, rank);
                    Path path;
                    if (area) {
                        path = new Path();
                        path.setFillType(Path.FillType.EVEN_ODD);
                    } else {
                        if (lines[kind][r] == null) lines[kind][r] = new Path();
                        path = lines[kind][r];
                    }
                    int parts = in.readUnsignedShort();
                    for (int k = 0; k < parts; k++) {
                        int n = in.readUnsignedShort();
                        for (int j = 0; j < n; j++) {
                            float x = (float) (in.readFloat() - OX);
                            float y = (float) (in.readFloat() - OY);
                            if (j == 0) path.moveTo(x, y);
                            else path.lineTo(x, y);
                        }
                        if (area) path.close();
                    }
                    if (kind == LAND) land.add(path);
                    else if (kind == LAKE) {
                        lakes.add(path);
                        lr.add(rank);
                    }
                }
            }
        }
        lakeRank = new int[lr.size()];
        for (int i = 0; i < lakeRank.length; i++) lakeRank[i] = lr.get(i);
    }

    /** the nearest bigger place, for "lähellä Tamperetta"-style captions */
    public Place nearest(double x, double y, int maxRank) {
        Place best = null;
        double bd = Double.MAX_VALUE;
        for (Place p : places) {
            if (p.rank > maxRank) continue;
            double d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
            if (d < bd) {
                bd = d;
                best = p;
            }
        }
        return best;
    }
}
